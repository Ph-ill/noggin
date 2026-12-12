import {
  artifactTypes,
  clock,
  counterText,
  listText,
  remaining,
  summary,
} from "../shared/artifacts.js";
import {
  addressedEdit,
  artifactIntent,
  fromText,
  wantsPin,
} from "./artifacts.js";
import { ensure } from "./service.js";

const escape = (s) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const short = (s) =>
  [...s].length > 38 ? [...s].slice(0, 37).join("") + "…" : s;
const stale =
  "This version has changed. Try the latest buttons or open it from /home.";
const hints = {
  checklist: "Moving house: boxes, book van",
  packing: "Beach bag: towel, hat",
  tracker: "Daily habits: water 8 cups, reading 10 min",
  card: "Contact: Name, Phone",
  routine: "Morning: stretch 2 min, breathe 30 sec",
  table: "Lunch: Place | Price, Cafe | $8, Deli | $6",
  poll: "Dinner: pizza, tacos",
};

export function artifactCard(x, live = {}, appUrl = "") {
  const { artifact: a, progress: p } = x;
  const button = (text, op, arg) => ({
    text: short(text),
    callback_data: ["a", x.id, x.revision, op, arg]
      .filter((v) => v !== undefined)
      .join(":"),
  });
  const rows = [];
  let heading =
    "🧩 " + artifactTypes[a.type] + "\n<b>" + escape(x.title) + "</b>";
  if (x.archived)
    return [
      heading + "\n📦 Archived",
      [[button("Restore", "restore")]],
      { parse_mode: "HTML" },
    ];
  if (live.fallback)
    heading +=
      "\nI made a simple checklist locally. You can add to it anytime.";
  if (live.confirm)
    return [
      heading + "\n\nRemove this artifact?",
      [[button("Keep it", "refresh"), button("Remove", "remove")]],
      { parse_mode: "HTML" },
    ];
  if (a.sections || a.steps) heading += "\n" + summary(a, p);
  if (a.options && p.pick != null)
    heading += "\n🎲 " + escape(a.options[p.pick]);
  // Leave room for the page number and line breaks.
  const limit = 4096 - heading.length - 32;
  // Paginate on escaped length as well as row count, so even a page of
  // quotes or a wide table cannot cut an HTML entity in half.
  const pages = [{ lines: [], rows: [], size: 0 }];
  function add(line, buttons = []) {
    let page = pages.at(-1);
    const escaped = escape(line);
    if (page.size + escaped.length > limit || page.rows.length >= 7) {
      page = { lines: [], rows: [], size: 0 };
      pages.push(page);
    }
    page.size += escaped.length + 1;
    page.lines.push(escaped);
    if (buttons.length) page.rows.push(buttons);
  }
  if (a.sections) {
    let i = 0;
    for (const section of a.sections) {
      if (section.title) add("— " + section.title);
      for (const item of section.items) {
        const label = (item.done ? "☑ " : "◯ ") + listText(item);
        add(label, [button(label, "tick", i++)]);
      }
    }
  } else if (a.counters) {
    a.counters.forEach((c, i) =>
      add(c.label + " · " + counterText(c), [
        button("−", "decrement", i),
        button("+  " + c.label, "increment", i),
      ]),
    );
    rows.push([button("Reset", "reset")]);
  } else if (a.rows) {
    a.rows.forEach((row, i) => {
      const star = p.pick === i ? "★ " : "☆ ";
      const btn = button(star + row[0], "star", i);
      const lines = row.map((v, j) => a.columns[j] + ": " + v);
      if (escape(lines.join("\n")).length + star.length <= limit)
        add(star + lines.join("\n"), [btn]);
      else for (const line of lines) add(star + line, [btn]);
    });
  } else if (a.fields) {
    a.fields.forEach((f, i) =>
      add(f.label + ": " + f.value, [button("✏️ " + f.label, "field", i)]),
    );
  } else if (a.options) {
    a.options.forEach((v, i) => {
      const label = (p.vote === i ? "✓ " : "◯ ") + v;
      add(label, [button(label, "vote", i)]);
    });
    rows.push([button("🎲 Pick for me", "pick")]);
  } else if (a.steps) {
    const step = a.steps[p.current],
      running = p.started_at != null;
    if (step) {
      add(step.text);
      if (step.seconds)
        add(
          clock(remaining(step, p)) +
            (running ? " left" : p.elapsed ? " · paused" : ""),
        );
      if (a.steps[p.current + 1]) add("Next · " + a.steps[p.current + 1].text);
      rows.push([
        running ? button("Pause", "pause") : button("Start", "start"),
        button(p.current === a.steps.length - 1 ? "Finish" : "Next", "next"),
      ]);
    }
    rows.push([
      ...(p.current ? [button("Back", "back")] : []),
      button("Reset", "reset"),
      button("↻", "refresh"),
    ]);
  }
  const page = Math.min(live.page || 0, pages.length - 1);
  const current = pages[page];
  rows.unshift(...current.rows);
  if (pages.length > 1) {
    heading += "\n" + (page + 1) + " of " + pages.length;
    rows.push([
      ...(page ? [button("←", "page", page - 1)] : []),
      ...(page + 1 < pages.length ? [button("→", "page", page + 1)] : []),
    ]);
  }
  const actions = [button(x.pinned ? "📍 Unpin" : "📌 Pin", "pin")];
  if (appUrl.startsWith("https://"))
    actions.push({
      text: "Open ↗",
      web_app: { url: appUrl + "/?artifact=" + x.id },
    });
  actions.push(button("✏️ Edit", "edit"), button("🗑", "delete"));
  rows.push(actions, [{ text: "↗ Move", callback_data: "move:" + x.id }]);
  if (live.token && live.expires > Date.now())
    rows.push([button("↶ Undo", "undo", live.token)]);
  return [
    heading + "\n\n" + current.lines.join("\n"),
    rows,
    { parse_mode: "HTML" },
  ];
}

export function artifactBot({
  service,
  call,
  send,
  edit,
  pin,
  appUrl,
  btn,
  chunks,
}) {
  const jobs = new Map();
  const stateKey = (key) => "artifact:" + key;
  async function render(id, key, { reopen, liveOnly, ...view }) {
    const s = service.scoped(id);
    const live = { ...s.bot(stateKey(key)), confirm: false, ...view };
    let item;
    try {
      item = s.get(key);
    } catch (e) {
      if (e.status !== 404) throw e;
    }
    if ((!item || liveOnly) && !live.mid) return;
    const card = item
      ? artifactCard(item, live, appUrl)
      : [
          "Removed.",
          live.token
            ? [[btn("↶ Undo", "a:" + key + ":gone:undo:" + live.token)]]
            : [],
        ];
    const unpin = (mid) =>
      call("unpinChatMessage", { chat_id: id, message_id: mid });
    if (live.mid) ensure(live.mid !== s.bot("home")?.mid);
    // An edit alone won't scroll Telegram to an old card. Like /shop, an
    // explicit open from Home or search brings the live controls to the end.
    const previous = reopen && item && live.mid;
    if (previous) {
      live.mid = null;
      live.pinned = false;
    }
    if (live.mid) {
      try {
        await edit(id, live.mid, ...card);
      } catch (err) {
        if (
          !/message.*not found|message.*(?:can't|cannot|can’t) be edited|message_id_invalid/i.test(
            err.message,
          )
        )
          throw err;
        if (liveOnly) return;
        if (live.pinned) await unpin(live.mid).catch(() => {});
        live.mid = null;
        live.pinned = false;
      }
    }
    if (!live.mid && item) {
      s.me();
      live.mid = (await send(id, ...card)).message_id;
      s.bot("reply" + live.mid, { artifact: key });
      s.bot("lastItem", key);
    }
    s.bot(stateKey(key), live);
    if (previous) {
      await call("deleteMessage", { chat_id: id, message_id: previous }).catch(
        () =>
          edit(id, previous, "Moved to the latest message.", []).catch(
            () => {},
          ),
      );
      if (item.pinned) await unpin(previous).catch(() => {});
    }
    if (live.mid && !!live.pinned !== !!item?.pinned) {
      if (item?.pinned) await pin(id, live.mid);
      else await unpin(live.mid);
      live.pinned = !!item?.pinned;
      s.bot(stateKey(key), live);
    }
  }
  // Serialize change events, including web writes and undo, with page taps.
  function show(id, key, view) {
    const name = id + ":" + key;
    const job = (jobs.get(name) || Promise.resolve())
      .catch(() => {})
      .then(() => render(id, key, view || {}));
    jobs.set(name, job);
    const done = () => {
      if (jobs.get(name) === job) jobs.delete(name);
    };
    job.then(done, done);
    return job;
  }
  const flush = (id, key) => jobs.get(id + ":" + key);
  service.events.on("artifact", (id, key, view) => {
    if (!id.startsWith("dev-"))
      show(id, key, { ...view, expires: Date.now() + 600000 });
  });

  async function handle({
    id,
    s,
    cb,
    mid,
    cmd,
    arg,
    prompt,
    raw,
    ask,
    say,
    detect,
  }) {
    const [action, key, revision, op, param] = cb?.data?.split(":") || [];
    if (action === "make") {
      ensure(Object.hasOwn(hints, key));
      await ask(
        "Reply with a title. You can add items too, like “" + hints[key] + "”.",
        { make: key },
      );
    } else if (cmd === "make" || cmd === "artifact" || prompt?.make) {
      const text = prompt?.make ? raw : arg;
      if (!text)
        await say(
          "🧩 What would you like to make?",
          chunks(
            Object.entries(artifactTypes).map(([k, v]) => btn(v, "make:" + k)),
          ),
        );
      else {
        const result = await s.createArtifact({
          artifact: fromText(text, prompt?.make),
          pinned: wantsPin(text),
        });
        await flush(id, result.item.id);
      }
    } else if (action === "a") {
      const live = s.bot(stateKey(key));
      ensure(live?.mid && live.mid === mid, stale);
      if (op === "undo") {
        ensure(live.token && live.token === param, stale);
        s.undo(param);
      } else {
        const x = s.get(key);
        ensure(x.kind === "artifact" && x.revision === revision, stale);
        if (op === "restore") await s.patch(key, { archived: false });
        else if (op === "edit")
          await ask(
            "Reply here or to the artifact. Try “add book van”, “rename to Big Move” or “tick boxes”.",
            { artifact: key },
          );
        else if (op === "field") {
          ensure(x.artifact.fields?.[+param], stale);
          await ask(
            "Reply with a new value for " +
              x.artifact.fields[+param].label +
              ".",
            { artifact: key, field: +param, revision },
          );
        } else if (op === "page" || op === "refresh" || op === "delete") {
          const page = op === "page" ? Number(param) : live.page;
          ensure(
            page === undefined ||
              (Number.isInteger(page) && page >= 0 && page < 200),
          );
          await show(id, key, { page, confirm: op === "delete" });
        } else if (op === "remove") {
          ensure(live.confirm, stale);
          s.remove(key);
        } else if (op === "pin") await s.patch(key, { pinned: !x.pinned });
        else
          await s.mutateArtifact(
            key,
            { op, ...(param !== undefined && { index: Number(param) }) },
            revision,
          );
      }
      await flush(id, key);
    } else if (prompt?.artifact) {
      await s.mutateArtifact(
        prompt.artifact,
        prompt.field === undefined
          ? { instruction: raw }
          : { op: "set_field", index: prompt.field, value: raw },
        prompt.revision,
      );
      await flush(id, prompt.artifact);
    } else if (detect && artifactIntent(raw)) {
      const { item } = await s.createArtifact({ description: raw });
      await flush(id, item.id);
    } else if (
      detect &&
      /^(?:add|tick|remove|check|uncheck|untick) /i.test(raw)
    ) {
      const target = addressedEdit(await s.items(), raw);
      if (!target) return false;
      await s.mutateArtifact(target.key, { instruction: target.instruction });
      await flush(id, target.key);
    } else return false;
    return true;
  }
  return {
    open: (id, key) => show(id, key, { reopen: true, page: 0 }),
    handle,
    flush,
  };
}
