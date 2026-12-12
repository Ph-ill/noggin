import { DatabaseSync } from "node:sqlite";
import {
  closeSync,
  constants,
  lstatSync,
  mkdirSync,
  openSync,
  writeFileSync,
  readFileSync,
  unlinkSync,
  readdirSync,
} from "node:fs";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { randomBytes, createHmac, createHash } from "node:crypto";
import { fileTypeFromBuffer } from "file-type";
import { z } from "zod";
import { canMove, defaults as defaultCategories } from "../shared/inbox.js";
import { archiveAges, archivedItems } from "../shared/archive.js";
import { eligible, recordActivity, restoreSchema } from "./archive.js";
import { categoryActions, findCategory, validLocation } from "./categories.js";
import {
  artifactIntent,
  creationSchema,
  mutationSchema,
  draft,
  fromText,
  wantsPin,
  artifactFields,
  localEdit,
  applyOperation,
} from "./artifacts.js";
import {
  captureKinds,
  classify,
  sensitive,
  local,
  inPeriod,
  untranscribed,
} from "./parse.js";
import { provider, preview } from "./providers.js";

export function ensure(
  ok,
  message = "That didn’t work. Please try again.",
  status = 400,
) {
  if (!ok) throw Object.assign(Error(message), { status, public: true });
}
const found = (x) => {
  ensure(x, "Couldn’t find that.", 404);
  return x;
};
const uid = () => randomBytes(9).toString("base64url");
const treeHash = (tree) => createHash("sha256").update(tree).digest("hex");
const undoWindow = 10 * 60 * 1000;
const value = z.string().trim().min(1).max(20000);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const settingsSchema = z
  .object({
    theme: z.enum(["system", "light", "dark"]),
    autoArchive: z.literal(archiveAges),
    nudges: z.literal([0, 1, 3, 5]),
    quietStart: time,
    quietEnd: time,
    timezone: z
      .string()
      .max(80)
      .refine((x) => {
        try {
          local(0, x);
          return true;
        } catch {
          return false;
        }
      }),
  })
  .partial()
  .strict();
const assignment = z.object({
  categoryId: z.string().min(1).optional(),
  subcategoryId: z.string().min(1).nullable().optional(),
});
const readItem = ({ doc }) => {
  const item = JSON.parse(doc);
  item.categoryId ??= item.kind;
  if (item.archived) item.archivedBy ??= "manual";
  return item;
};
const patchSchema = z
  .object({
    ...assignment.shape,
    body: value,
    kind: z.enum(captureKinds),
    pinned: z.boolean(),
    archived: z.boolean(),
    minutes: z.number().int().min(1).max(1440),
    action: z.enum([
      "now",
      "next",
      "later",
      "done",
      "stuck",
      "skip",
      "resume",
      "toggle",
      "ingredients",
    ]),
    entry: z.string(),
    step: z.number().int().nonnegative(),
  })
  .partial()
  .strict();
export function createService(env, options = {}) {
  const clock = options.now ?? (() => Date.now());
  const dir = env.DATA_DIR || "data",
    uploads = join(dir, "uploads");
  mkdirSync(uploads, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, "noggin.sqlite"));
  db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,name TEXT,status TEXT,settings TEXT);
 CREATE TABLE IF NOT EXISTS tokens(hash TEXT PRIMARY KEY,user_id TEXT,type TEXT,expires INTEGER);
 CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY,user_id TEXT,doc TEXT);
 CREATE INDEX IF NOT EXISTS owner ON items(user_id);
 CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(user_id UNINDEXED,id UNINDEXED,content,tokenize='unicode61 remove_diacritics 2');
 CREATE TABLE IF NOT EXISTS undos(user_id TEXT,id TEXT PRIMARY KEY,changes TEXT,expires INTEGER);
 CREATE TABLE IF NOT EXISTS bot_state(user_id TEXT,key TEXT,data TEXT,PRIMARY KEY(user_id,key));`);
  // Virtual defaults leave every pre-category item and undo record untouched.
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS category_config(
      user_id TEXT PRIMARY KEY, tree TEXT NOT NULL
    );
    UPDATE users SET settings=json_insert(settings, '$.autoArchive', 'never')
      WHERE json_type(settings, '$.autoArchive') IS NULL;
    COMMIT`);
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    db.close();
    throw error;
  }
  const events = new EventEmitter();
  events.setMaxListeners(0);
  const ai = provider(env, db, events);
  const admins = (env.ADMIN_TELEGRAM_IDS || "")
    .split(",")
    .map((x) => x.trim())
    .filter((x) => /^\d+$/.test(x));
  const defaults = {
    theme: "system",
    quietStart: "21:00",
    quietEnd: "08:00",
    timezone: env.TZ || "UTC",
    nudges: 0,
    autoArchive: "never",
  };
  const secret = env.SESSION_SECRET || randomBytes(32);
  const hash = (t) => createHmac("sha256", secret).update(t).digest("hex");
  const statement = (s) => db.prepare(s);
  function user(id) {
    const row = statement("SELECT * FROM users WHERE id=?").get(String(id));
    return (
      row && {
        ...row,
        admin: admins.includes(row.id),
        settings: { ...defaults, ...JSON.parse(row.settings) },
      }
    );
  }
  function register(id, name, dev = false) {
    id = String(id);
    statement("INSERT OR IGNORE INTO users VALUES(?,?,?,?)").run(
      id,
      sensitive(name) ? "Friend" : name.slice(0, 80),
      admins.includes(id) || dev ? "approved" : "pending",
      JSON.stringify({ autoArchive: defaults.autoArchive }),
    );
    return user(id);
  }
  for (const admin of admins) {
    register(admin, "Admin");
    statement("UPDATE users SET status='approved' WHERE id=?").run(admin);
  }
  const approved = (id) => {
    const u = user(id);
    ensure(u?.status === "approved", "Please log in through Telegram.", 401);
    return u;
  };
  function issue(id, type = "session") {
    approved(id);
    const t = randomBytes(32).toString("base64url");
    statement("INSERT INTO tokens VALUES(?,?,?,?)").run(
      hash(t),
      String(id),
      type,
      Date.now() + (type === "magic" ? 900000 : 2592000000),
    );
    return t;
  }
  function authenticate(token, magic = false) {
    ensure(
      typeof token === "string" && token.length === 43,
      "Please request a fresh login link.",
      401,
    );
    const row = statement(
      magic
        ? "DELETE FROM tokens WHERE hash=? AND type='magic' RETURNING *"
        : "SELECT * FROM tokens WHERE hash=? AND type='session'",
    ).get(hash(token));
    ensure(
      row && row.expires > Date.now(),
      "Please request a fresh login link.",
      401,
    );
    return approved(row.user_id);
  }
  function check(text) {
    ensure(
      !sensitive(text),
      "🔐 That looks like a password, so I didn’t keep it — " +
        (env.PASSWORD_MANAGER_HINT ||
          "a password manager is the safe place for that."),
      422,
    );
  }
  function scoped(id) {
    id = String(id);
    const me = () => approved(id);
    me();
    const rows = () =>
      statement("SELECT doc FROM items WHERE user_id=? ORDER BY rowid DESC")
        .all(id)
        .map(readItem);
    function get(key) {
      me();
      return readItem(
        found(
          statement("SELECT doc FROM items WHERE user_id=? AND id=?").get(
            id,
            key,
          ),
        ),
      );
    }
    function write(key, item) {
      statement("DELETE FROM search WHERE user_id=? AND id=?").run(id, key);
      if (!item)
        return statement("DELETE FROM items WHERE user_id=? AND id=?").run(
          id,
          key,
        );
      statement(
        "INSERT INTO items VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET doc=excluded.doc WHERE items.user_id=excluded.user_id",
      ).run(key, id, JSON.stringify(item));
      statement("INSERT INTO search VALUES(?,?,?)").run(
        id,
        key,
        [
          item.title,
          item.body,
          item.description,
          ...(item.entries || []).map((e) => e.text),
          ...(item.ingredients || []),
        ].join(" "),
      );
    }
    function categories() {
      me();
      const row = statement(
        "SELECT tree FROM category_config WHERE user_id=?",
      ).get(id);
      if (!row) return structuredClone(defaultCategories);
      const tree = JSON.parse(row.tree);
      // Accounts customized before artifacts have only the original built-ins.
      if (!tree.some((c) => c.id === "artifact")) {
        const artifact = structuredClone(
          defaultCategories.find((c) => c.id === "artifact"),
        );
        // A user may already have named a different category Artifacts.
        const names = new Set(tree.map((c) => c.name.toLowerCase()));
        for (let i = 2; names.has(artifact.name.toLowerCase()); i++)
          artifact.name = "Artifacts " + i;
        tree.push(artifact);
      }
      return tree;
    }
    function destination(data, old) {
      const { categoryId, subcategoryId } = assignment.parse(data);
      if (categoryId === undefined && subcategoryId === undefined) return;
      const tree = categories();
      const child = subcategoryId && found(findCategory(tree, subcategoryId));
      const target = {
        categoryId: categoryId ?? child?.parentId ?? old?.categoryId,
      };
      ensure(target.categoryId, "Choose a parent category.");
      const parent = found(tree.find((c) => c.id === target.categoryId));
      if (child) target.subcategoryId = child.id;
      target.kind = parent.kind;
      ensure(
        !data.kind || data.kind === parent.kind,
        "Choose a matching type.",
      );
      ensure(
        validLocation(tree, target, true),
        "Choose a visible category and one of its subcategories.",
      );
      return target;
    }
    // Synchronous unit of work. Only changed documents go in the short-lived undo record.
    function change(
      fn,
      { undoId, fallback, settings, batchId, restoring } = {},
    ) {
      me();
      const before = new Map(rows().map((x) => [x.id, x]));
      const map = structuredClone(before);
      const tree = categories();
      const previousTree = JSON.stringify(tree);
      const now = clock();
      const item = fn(map, tree, now);
      const nextTree = JSON.stringify(tree);
      const tasks = [...map.values()].filter(
        (t) => t.kind === "task" && !t.archived && t.state !== "done",
      );
      if (!batchId && !tasks.some((t) => t.state === "now")) {
        const t = tasks
          .filter((t) => t.state === "next")
          .sort((a, b) => (a.queued || a.created) - (b.queued || b.created))[0];
        if (t) Object.assign(t, { state: "now", started: now });
      }
      const changes = [];
      db.exec("BEGIN IMMEDIATE");
      try {
        if (settings)
          statement("UPDATE users SET settings=? WHERE id=?").run(
            JSON.stringify(settings),
            id,
          );
        if (previousTree !== nextTree) {
          statement("INSERT OR REPLACE INTO category_config VALUES(?,?)").run(
            id,
            nextTree,
          );
          changes.push({ tree: previousTree, after: treeHash(nextTree) });
        }
        for (const key of new Set([...map.keys(), ...before.keys()])) {
          const prev = before.get(key),
            next = map.get(key);
          if (JSON.stringify(prev) === JSON.stringify(next)) continue;
          if (next) {
            if (!undoId) next.revision = uid();
            recordActivity(next, prev, now, batchId, undoId);
          }
          changes.push({ key, prev, after: next?.revision });
          // Bulk archive transitions never change the searchable content.
          if (batchId || restoring)
            statement("UPDATE items SET doc=? WHERE user_id=? AND id=?").run(
              JSON.stringify(next),
              id,
              key,
            );
          else write(key, next);
        }
        // Automatic batches are reversible by ID while archived, without copying
        // every item into the short-lived undo log.
        const undo = !batchId && !undoId && changes.length ? uid() : undefined,
          expires = Date.now() + undoWindow;
        if (undoId)
          statement("DELETE FROM undos WHERE user_id=? AND id=?").run(
            id,
            undoId,
          );
        else if (undo)
          statement("INSERT INTO undos VALUES(?,?,?,?)").run(
            id,
            undo,
            JSON.stringify(changes),
            expires,
          );
        db.exec("COMMIT");
        // Undoing a capture can drop the last reference immediately.
        if (undoId) cleanup();
        else if (
          changes.some(
            ({ key, prev }) =>
              prev?.file && prev.file.id !== map.get(key)?.file?.id,
          )
        )
          scheduleCleanup(expires);
        if (changes.length) events.emit("change", id);
        else if (settings) events.emit("change", id, "settings");
        for (const { key, prev } of changes) {
          const next = map.get(key);
          if ((next || prev)?.kind === "artifact")
            events.emit("artifact", id, key, {
              token: restoring && changes.length > 1 ? undefined : undo,
              fallback,
              liveOnly: prev && next && !!prev.archived !== !!next.archived,
            });
        }
        return { item, undo };
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    }
    const entries = (list) =>
      list.map((text) => ({ text, id: uid(), checked: false }));
    const make = (body, fields, file) => ({
      id: uid(),
      created: clock(),
      body,
      categoryId: fields.kind,
      ...fields,
      file,
      ...(fields.entries ? { entries: entries(fields.entries) } : {}),
      ...(fields.kind === "task" ? { state: "next" } : {}),
    });
    async function createArtifact(input) {
      me();
      const { categoryId, subcategoryId, ...payload } = input ?? {};
      const data = creationSchema.parse(payload);
      const location = { categoryId, subcategoryId, kind: "artifact" };
      // Validate before generation and recheck after any provider call.
      destination(location);
      let widget = data.artifact,
        fallback = false,
        pinned = data.pinned || false;
      if (data.description) {
        check(data.description);
        pinned = wantsPin(data.description);
        widget = await ai.artifact(data.description);
        if (!widget) {
          widget = fromText(data.description, "checklist", true);
          fallback = true;
        }
      } else if (!widget) {
        check(data.title + "\n" + (data.items || ""));
        widget = draft(data.type, data.title, data.items);
      }
      const fields = artifactFields(widget, undefined, check);
      const item = make(fields.body, {
        ...fields,
        pinned,
        ...destination(location),
      });
      if (options.created) item.created = options.created(rows().length);
      return {
        ...change(
          (map) => {
            map.set(item.id, item);
            return item;
          },
          { fallback },
        ),
        fallback,
      };
    }
    async function mutateArtifact(key, input, revision) {
      const x = get(key);
      ensure(x.kind === "artifact", "Couldn’t find that artifact.", 404);
      const data = mutationSchema.parse(input);
      let operations = data.operations || [data];
      if (data.instruction) {
        check(data.instruction);
        const aiEdit = await ai.edit(x.artifact, data.instruction);
        const edit = aiEdit || localEdit(x.artifact, data.instruction);
        ensure(edit, "Try “add book van” or “rename to Big Move”.");
        const patch = mutationSchema.parse(edit);
        operations = patch.operations || [patch];
      }
      return change((map) => {
        const item = found(map.get(key));
        ensure(
          item.revision === x.revision &&
            (revision === undefined || revision === item.revision),
          "This changed while you were editing. Try again.",
          409,
        );
        for (const operation of operations)
          applyOperation(item.artifact, item.progress, operation, ensure);
        return Object.assign(
          item,
          artifactFields(item.artifact, item.progress, check),
        );
      });
    }
    async function capture(input, buffer, detect = true) {
      let { body = "", kind } = input;
      me();
      z.string().max(20000).parse(body);
      body = body.trim();
      if (kind !== undefined) z.enum(captureKinds).parse(kind);
      check(body);
      const target = destination(input);
      const autoDetect = detect && !kind && !target;
      if (
        target?.kind === "artifact" ||
        (autoDetect && !buffer && artifactIntent(body))
      ) {
        ensure(!buffer && detect, "Use the artifact creator.");
        return createArtifact({
          description: body,
          categoryId: input.categoryId,
          subcategoryId: input.subcategoryId,
        });
      }
      let file,
        bytes = buffer;
      if (buffer) {
        ensure(buffer.length <= 20 * 1024 * 1024, "That file is over 20 MB.");
        file = await identify(buffer);
        ensure(file, "Please choose a photo or voice recording.");
        if (file.audio) {
          const transcript = await ai.transcribe(buffer, file.mime, file.ext);
          if (transcript) {
            check(transcript);
            // Treat spoken requests as commands before storing any capture or audio.
            const description = transcript.trim();
            if (autoDetect && artifactIntent(description))
              return createArtifact({ description });
          }
          body = [body, transcript || untranscribed].filter(Boolean).join("\n");
        } else body ||= "Photo";
      }
      value.parse(body);
      if (file?.audio) check(body);
      const { tasks, ...fields } = await ai.classify(
        body,
        target?.kind ?? kind,
        categories(),
      );
      if (["link", "video"].includes(fields.kind) && fields.url) {
        const { image, ...meta } = await (options.preview || preview)(
          fields.url,
        );
        Object.assign(fields, meta);
        if (image && !file) {
          file = await identify(image);
          if (file && !file.audio) bytes = image;
          else file = undefined;
        }
      }
      // The category may have disappeared during transcription, AI or preview.
      if (target) Object.assign(fields, destination(input));
      else if (!validLocation(categories(), fields, true)) {
        fields.categoryId = fields.kind;
        delete fields.subcategoryId;
      }
      const items = tasks
        ? tasks.map((title) => {
            check(title);
            return make(
              title,
              { ...fields, ...classify(title, "task"), title },
              file,
            );
          })
        : [make(body, fields, file)];
      if (options.created) {
        const start = rows().length;
        items.forEach((item, i) => (item.created = options.created(start + i)));
      }
      me();
      if (file)
        writeFileSync(join(uploads, file.id), bytes, {
          mode: 0o600,
          flag: "wx",
        });
      const result = change((map) => {
        for (const item of items) map.set(item.id, item);
        return items[0];
      });
      if (tasks) result.items = items;
      return result;
    }
    async function patch(key, input) {
      const data = patchSchema.parse(input);
      const old = get(key);
      if (old.kind === "artifact") {
        ensure(
          Object.keys(data).every((k) =>
            ["archived", "pinned", "categoryId", "subcategoryId"].includes(k),
          ),
          "Please use the artifact controls.",
        );
      }
      const body = data.body ?? old.body;
      check(body);
      const target = destination(data, old);
      const kind = target?.kind ?? data.kind ?? old.kind;
      ensure(canMove(old, { kind }), "Artifacts need an artifact category.");
      const fresh =
        kind !== old.kind || (data.body && body !== old.body)
          ? make(body, classify(body, kind), old.file)
          : null;
      if (data.action === "stuck") ensure(old.kind === "task");
      const steps =
        data.action === "stuck" && !old.tiny ? await ai.steps(old.title) : null;
      return change((map, tree) => {
        let x = found(map.get(key));
        ensure(
          x.revision === old.revision,
          "This changed while you were editing. Try again.",
          409,
        );
        if (fresh) {
          if (x.kind === "task" && fresh.kind === "task")
            Object.assign(fresh, {
              state: x.state,
              started: x.started,
              minutes: x.minutes,
            });
          x = {
            ...fresh,
            id: key,
            created: x.created,
            pinned: x.pinned,
            archived: x.archived,
            archivedAt: x.archivedAt,
            archivedBy: x.archivedBy,
            archiveBatch: x.archiveBatch,
            ...(kind === old.kind && {
              categoryId: old.categoryId,
              subcategoryId: old.subcategoryId,
            }),
          };
          map.set(key, x);
        }
        if (target) {
          ensure(
            validLocation(tree, target, true),
            "That category changed. Try again.",
            409,
          );
          x.categoryId = target.categoryId;
          if (target.subcategoryId) x.subcategoryId = target.subcategoryId;
          else delete x.subcategoryId;
        }
        for (const k of ["pinned", "archived"])
          if (data[k] !== undefined && data[k] !== !!x[k]) x[k] = data[k];
        if (data.minutes !== undefined) {
          ensure(x.kind === "task");
          x.minutes = data.minutes;
        }
        if (x.archived && x.state === "now") x.state = "next";
        if (data.entry) {
          const e = found(x.entries?.find((e) => e.id === data.entry));
          e.checked = !e.checked;
        }
        if (data.step !== undefined) {
          const step = found(x.tiny?.[data.step]);
          step.checked = !step.checked;
        }
        const a = data.action;
        if (a === "ingredients") {
          ensure(x.ingredients?.length, "No ingredients yet.");
          const list = make(x.ingredients.join(", "), {
            kind: "shopping",
            title: x.title,
            entries: x.ingredients,
          });
          map.set(list.id, list);
          return list;
        }
        if (a) {
          ensure(x.kind === "task");
          if (["now", "resume", "stuck"].includes(a)) {
            for (const t of map.values())
              if (t.state === "now") t.state = "next";
            Object.assign(x, {
              state: "now",
              archived: false,
              started: Date.now(),
              short: a === "stuck",
            });
            if (steps) x.tiny = entries(steps);
          } else if (a !== x.state) {
            const hasNext = () =>
              [...map.values()].some(
                (t) => t.id !== key && !t.archived && t.state === "next",
              );
            // With nobody else queued, change() would promote it straight back.
            if (a === "next" && x.state === "now" && !hasNext()) return x;
            x.state =
              a === "skip"
                ? hasNext()
                  ? "next"
                  : "later"
                : a === "toggle"
                  ? x.state === "done"
                    ? "next"
                    : "done"
                  : a;
            x.queued = Date.now() + 1;
            x.short = false;
          }
        }
        return x;
      });
    }
    function list(kind) {
      me();
      if (kind === "shopping")
        return rows()
          .filter((x) => !x.archived && x.kind === "shopping")
          .reverse()
          .flatMap((x) => x.entries.map((e) => ({ ...e, item: x.id })));
      ensure(kind === "todo");
      return rows()
        .filter((x) => !x.archived && x.kind === "task")
        .reverse();
    }
    function bot(key, data) {
      me();
      if (data !== undefined)
        statement("INSERT OR REPLACE INTO bot_state VALUES(?,?,?)").run(
          id,
          key,
          JSON.stringify(data),
        );
      return JSON.parse(
        statement("SELECT data FROM bot_state WHERE user_id=? AND key=?").get(
          id,
          key,
        )?.data || "null",
      );
    }
    function sweep(settings) {
      const age = (settings ?? me().settings).autoArchive;
      if (age === "never" || !archiveAges.includes(age)) return { count: 0 };
      const batchId = uid();
      let count = 0;
      const pinned = (key) => bot("artifact:" + key)?.pinned;
      change(
        (map, tree, now) => {
          for (const item of map.values()) {
            if (!eligible(item, age, now, pinned)) continue;
            item.archived = true;
            count++;
          }
        },
        { batchId, settings },
      );
      return count ? { count, batchId } : { count };
    }
    return {
      ...categoryActions({ categories, change, uid, ensure, found, check }),
      me,
      get,
      capture,
      createArtifact,
      mutateArtifact,
      patch,
      list,
      bot,
      sweep: () => sweep(),
      settings(input) {
        const previous = me().settings;
        const settings = { ...previous, ...settingsSchema.parse(input) };
        ensure(archiveAges.includes(settings.autoArchive));
        if (
          settings.autoArchive !== previous.autoArchive &&
          settings.autoArchive !== "never"
        ) {
          const result = sweep(settings);
          return { ...me(), sweep: result };
        }
        statement("UPDATE users SET settings=? WHERE id=?").run(
          JSON.stringify(settings),
          id,
        );
        events.emit("change", id, "settings");
        return me();
      },
      archive() {
        me();
        return archivedItems(rows());
      },
      restoreArchive(input) {
        const { scope, batchId } = restoreSchema.parse(input);
        let count = 0;
        const { undo } = change(
          (map) => {
            for (const x of map.values()) {
              if (!x.archived || (scope !== "all" && x.archivedBy !== "auto"))
                continue;
              if (scope === "batch" && x.archiveBatch !== batchId) continue;
              x.archived = false;
              count++;
            }
            if (scope === "batch") found(count);
          },
          { restoring: true },
        );
        return { count, undo };
      },
      async items(query = "", kind, filter = {}) {
        const { categoryId, subcategoryId } = assignment.parse(filter);
        if (categoryId || subcategoryId) {
          const tree = categories();
          if (categoryId) found(tree.find((c) => c.id === categoryId));
          if (subcategoryId) {
            const sub = found(findCategory(tree, subcategoryId));
            ensure(
              sub.parentId && (!categoryId || sub.parentId === categoryId),
            );
          }
        }
        const { timezone } = me().settings;
        ensure(query.length <= 500);
        check(query);
        const includeArchived =
          !!query.trim() || filter.includeArchived === "true";
        const parsed = query ? await ai.search(query) : {};
        me();
        const words = parsed.q?.match(/[\p{L}\p{N}]+/gu)?.slice(0, 25);
        const results = words?.length
          ? statement(
              "SELECT i.doc FROM search JOIN items i ON i.id=search.id AND i.user_id=search.user_id WHERE search.user_id=? AND search MATCH ? ORDER BY rank,i.rowid DESC",
            )
              .all(id, words.map((w) => '"' + w + '"*').join(" AND "))
              .map(readItem)
          : rows().sort((a, b) => b.created - a.created);
        return results.filter(
          (x) =>
            (!x.archived || includeArchived) &&
            (!categoryId || x.categoryId === categoryId) &&
            (!subcategoryId || x.subcategoryId === subcategoryId) &&
            (!kind || x.kind === kind) &&
            (!parsed.kind || x.kind === parsed.kind) &&
            inPeriod(x.created, parsed.period, timezone),
        );
      },
      attachment(key) {
        const file = found(get(key).file);
        return { ...file, buffer: readFileSync(join(uploads, file.id)) };
      },
      remove(key) {
        return change((map) => {
          found(map.get(key));
          map.delete(key);
        });
      },
      clear(kind) {
        ensure(["shopping", "todo"].includes(kind));
        return change((map) => {
          for (const x of map.values()) {
            if (x.archived) continue;
            if (kind === "todo" && x.state === "done") x.archived = true;
            if (kind === "shopping" && x.kind === "shopping") {
              const rowsBefore = x.entries;
              x.entries = x.entries.filter((e) => !e.checked);
              if (!x.entries.length) {
                x.archived = true;
                x.entries = rowsBefore;
              }
            }
          }
        });
      },
      choose() {
        const minute = local(Date.now(), me().settings.timezone).minute;
        const score = (t) =>
          t.minutes +
          (minute >= 1080 && t.minutes > 10 ? 15 : 0) +
          (t.state === "later" ? 5 : 0);
        const selected = found(
          list("todo")
            .filter((t) => t.state !== "done")
            .sort((a, b) => score(a) - score(b))[0],
        );
        return patch(selected.id, { action: "now" });
      },
      undo(token) {
        return change(
          (map, tree) => {
            const data = found(
              statement(
                "SELECT changes FROM undos WHERE user_id=? AND id=? AND expires>?",
              ).get(id, token, Date.now()),
            );
            for (const { key, prev, after, tree: prior } of JSON.parse(
              data.changes,
            )) {
              if (prior) {
                ensure(
                  treeHash(JSON.stringify(tree)) === after,
                  "Categories changed. Undo the newer edit first.",
                  409,
                );
                tree.splice(0, tree.length, ...JSON.parse(prior));
                continue;
              }
              ensure(
                map.get(key)?.revision === after,
                "A newer edit is here. Undo that one first.",
                409,
              );
              if (prev) map.set(key, prev);
              else map.delete(key);
            }
            ensure(
              [...map.values()].every((x) => validLocation(tree, x)),
              "That category changed. Undo the newer change first.",
              409,
            );
          },
          { undoId: token },
        );
      },
    };
  }
  function moderate(admin, id, status) {
    ensure(
      approved(admin).admin &&
        !admins.includes(id) &&
        ["approved", "blocked"].includes(status),
      "Admins only.",
      403,
    );
    found(user(id));
    statement("UPDATE users SET status=? WHERE id=?").run(status, id);
    if (status === "blocked")
      statement("DELETE FROM tokens WHERE user_id=?").run(id);
    events.emit("change", id);
  }
  let cleanupTimer;
  function scheduleCleanup(expires) {
    // New deletes have a full undo window, so an existing timer runs first.
    const delay = Math.max(1, Math.min(undoWindow, expires - Date.now()));
    cleanupTimer ??= setTimeout(cleanup, delay).unref();
  }
  function cleanup() {
    clearTimeout(cleanupTimer);
    cleanupTimer = undefined;
    let keep;
    try {
      keep = retainedMedia();
    } catch (error) {
      // An incomplete reference scan (e.g. malformed JSON) must neither
      // delete files nor turn an already committed Undo into a failure.
      if (error.code !== "ERR_SQLITE_ERROR") throw error;
      return;
    }
    sweepUploads(keep);
  }
  function retainedMedia() {
    const now = Date.now();
    statement("DELETE FROM tokens WHERE expires<=?").run(now);
    statement("DELETE FROM undos WHERE expires<=?").run(now);

    // Check exact references across all owners once, before unlinking anything.
    const keep = new Set();
    for (const { file } of statement(
      "SELECT json_extract(doc, '$.file.id') AS file FROM items",
    ).iterate())
      if (file) keep.add(file);

    // Rebuild the timer even after a restart. Only the last undo protecting
    // a file matters, and files still on items need no timer.
    let next = Infinity;
    for (const { file, expires } of statement(
      `SELECT json_extract(value, '$.prev.file.id') AS file, expires
       FROM undos, json_each(undos.changes) ORDER BY expires DESC`,
    ).iterate()) {
      if (!file || keep.has(file)) continue;
      keep.add(file);
      next = Math.min(next, expires);
    }
    if (next !== Infinity) scheduleCleanup(next);
    return keep;
  }
  function sweepUploads(keep) {
    let root = uploads,
      fd,
      removed = 0;
    try {
      if (!lstatSync(dir).isDirectory()) return;
      if (process.platform === "linux") {
        // Pin the directory so a concurrent symlink swap cannot redirect unlink.
        fd = openSync(uploads, constants.O_DIRECTORY | constants.O_NOFOLLOW);
        root = `/proc/self/fd/${fd}`;
      } else if (!lstatSync(uploads).isDirectory()) return;
      for (const file of readdirSync(root)) {
        if (!/^[\w-]{12}$/.test(file) || keep.has(file)) continue;
        const path = join(root, file);
        try {
          const stat = lstatSync(path);
          if (!stat.isFile() || stat.nlink !== 1) continue;
          unlinkSync(path);
          removed++;
        } catch {
          // A missing or inaccessible file must not block the rest of the sweep.
        }
      }
    } catch {
      return; // Retry an unavailable directory on the next sweep.
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
    if (removed)
      console.info(`Media cleanup: removed ${removed} orphan file(s)`);
  }
  function recipients() {
    return statement("SELECT id FROM users WHERE status='approved'")
      .all()
      .map((r) => r.id);
  }
  let nextSweep = 0;
  // Run from the existing maintenance tick even when Telegram is disabled.
  function maintain() {
    cleanup();
    if (clock() < nextSweep) return;
    nextSweep = clock() + (options.sweepInterval ?? 30 * 60000);
    for (const id of recipients()) {
      try {
        scoped(id).sweep();
      } catch {
        console.warn(
          "Couldn’t auto-archive for one account. Will retry next sweep.",
        );
      }
    }
  }
  return {
    maintain,
    events,
    register,
    admins,
    user,
    issue,
    authenticate,
    scoped,
    moderate,
    cleanup,
    check,
    users(admin) {
      ensure(approved(admin).admin, "Admins only.", 403);
      return statement("SELECT id,name,status FROM users").all();
    },
    recipients,
    logout(token) {
      statement("DELETE FROM tokens WHERE hash=?").run(hash(token));
    },
    close() {
      clearTimeout(cleanupTimer);
      db.close();
    },
  };
}
async function identify(buffer) {
  try {
    const type = await fileTypeFromBuffer(buffer);
    if (
      !type ||
      ![
        "jpg",
        "png",
        "gif",
        "webp",
        "avif",
        "heic",
        "mp3",
        "m4a",
        "mp4",
        "ogg",
        "opus",
        "oga",
        "wav",
        "webm",
        "aac",
        "flac",
      ].includes(type.ext)
    )
      return;
    const audio = !type.mime.startsWith("image/");
    return {
      id: uid(),
      ext: type.ext,
      mime: type.mime
        .replace("video/", "audio/")
        .replace("application/ogg", "audio/ogg"),
      audio,
    };
  } catch {}
}
