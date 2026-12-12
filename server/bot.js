import {
  ageLabel,
  archiveAges,
  archiveHint,
  archiveNote,
  sweepNotice,
} from "../shared/archive.js";
import { artifactBot } from "./artifact-bot.js";
import { captureKinds, local } from "./parse.js";
import { ensure } from "./service.js";
import { createHash } from "node:crypto";
import { categoryChat } from "./category-chat.js";
import { categories, inbox, defaults, locationOf } from "../shared/inbox.js";
const signature = (card) =>
  createHash("sha256").update(JSON.stringify(card)).digest("hex");
const label = (k) =>
  categories[k][1] +
  " " +
  (k === "ai_snippet" ? "AI snippet" : k[0].toUpperCase() + k.slice(1));
const btn = (text, callback_data) => ({ text, callback_data });
const chunks = (array, n = 2) =>
  Array.from({ length: Math.ceil(array.length / n) }, (_, i) =>
    array.slice(i * n, i * n + n),
  );
const escape = (t) =>
  t.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const undo = (t) => (t ? [[btn("↶ Undo", "undo:" + t)]] : []);
const commands = {
  start: "Meet Noggin",
  home: "Your pinned dashboard",
  now: "Focus on one thing",
  list: "Your lists",
  shop: "Shopping list",
  todo: "To-do list",
  make: "Create an interactive artifact",
  artifact: "Make a list, tracker, poll or more",
  find: "Search your captures",
  recent: "Open your inbox",
  archive: "Browse and restore archived items",
  categories: "Arrange your categories",
  newcategory: "Add a category",
  move: "Move a capture",
  login: "Open the app",
  settings: "Theme, nudges and auto-archive",
  help: "How to use Noggin",
  users: "Manage friends (admins)",
};
const menus = Object.entries(commands).map(([command, description]) => ({
  command,
  description,
}));
const startCard = [
  "🌱 Meet Noggin · 1 of 3\nSend a thought, a link, a photo or a voice note. I’ll sort it for you.",
  [[btn("Try it →", "intro")]],
];
const menu = [
  [btn("☀️ One Thing", "now"), btn("📥 Inbox", "recent")],
  [btn("🛒 Shopping", "shop"), btn("✅ To-do", "todo")],
  [btn("🔍 Find", "find"), btn("⚙️ Settings", "settings")],
  [btn("Open Noggin ↗", "login")],
];
const help =
  "Send anything to save it. Try “milk, bread and eggs” or “call Sam”. Ask “Sam’s number” or “what should I do now?”\n\nSee your latest captures by category with /home. Reply to a saved note to edit it. Tap Move to give it a new home. Arrange your categories with /categories. Choose Auto-archive in /settings and bring things back with /archive.\n\n🧩 Try /make (or /artifact), or send “make a packing list for the beach and pin it”. Reply to the artifact to change it.";
const controls = (id) => [
  [
    btn("✓ Done", "done:" + id),
    btn("Stuck", "stuck:" + id),
    btn("Not now", "skip:" + id),
  ],
];
function shortTitle(item) {
  const prefix = item.state === "done" ? "✓ " : "";
  const title =
    prefix +
    (item.title || item.body).replace(/\s+/g, " ").trim().toWellFormed();
  const chars = [...title];
  return chars.length > 44
    ? chars
        .slice(0, 43)
        .join("")
        .replace(/[,\s]+$/, "") + "…"
    : title;
}
function archiveCard(items, page = 0, notice = "") {
  const pages = Math.ceil(items.length / 6);
  page = Math.max(0, Math.min(page, pages - 1));
  const rows = [];
  let text =
    "📦 Archive" +
    (pages ? " · " + (page + 1) + " of " + pages : "") +
    (notice ? "\n" + notice : "");
  if (!items.length)
    return [text + "\nYour archive is empty.", [[btn("Settings", "settings")]]];
  for (const x of items.slice(page * 6, page * 6 + 6)) {
    const title = categories[x.kind][1] + " " + shortTitle(x);
    text += "\n\n" + title + "\n" + archiveNote(x);
    rows.push([btn("Restore · " + title, "restore:" + x.id + ":" + page)]);
  }
  if (pages > 1)
    rows.push([
      ...(page ? [btn("← Newer", "archpage:" + (page - 1))] : []),
      ...(page + 1 < pages ? [btn("Older →", "archpage:" + (page + 1))] : []),
    ]);
  rows.push([btn("Restore all", "restoreAsk:all:" + page)]);
  if (items.some((x) => x.archivedBy === "auto"))
    rows.push([btn("Restore all auto-archived", "restoreAsk:auto:" + page)]);
  return [text, rows];
}
export function homeCard(items, kind, page = 0, tree = defaults) {
  const { all, groups } = inbox(items, tree);
  const group = groups.get(kind);
  const category = (key) => {
    const c = tree.find((c) => c.id === key);
    return c.emoji + " " + c.name;
  };
  const empty = "\n  · nothing yet";
  if (group) {
    const heading = category(kind) + " · " + group.length;
    const back = [btn("← Back to home", "home")];
    if (!group.length) return [heading + empty, [back]];
    const pages = Math.ceil(group.length / 8);
    page = Math.max(0, Math.min(page, pages - 1));
    const rows = group.slice(page * 8, page * 8 + 8).map((x) => [
      // Open details separately so item actions never replace the pinned card.
      btn(shortTitle(x), "inspect:" + x.id),
    ]);
    const jump = (n) => "home:" + kind + ":" + n;
    const nav = [];
    if (page) nav.push(btn("← Newer", jump(page - 1)));
    if (page + 1 < pages) nav.push(btn("Older →", jump(page + 1)));
    if (nav.length) rows.push(nav);
    rows.push(back);
    return [heading + "\nNewest first · " + (page + 1) + " of " + pages, rows];
  }

  const entries = [...groups].map(([key, captures]) => {
    const children = tree
      .find((c) => c.id === key)
      .subcategories.filter((c) => !c.archived);
    const counts = new Map();
    for (const x of captures)
      counts.set(x.subcategoryId, (counts.get(x.subcategoryId) || 0) + 1);
    return {
      key,
      heading: category(key) + " · " + captures.length,
      previews: captures.slice(0, 2).map((x) => "\n  • " + shortTitle(x)),
      children: children.map(
        (c) => "\n  ↳ " + c.name + " · " + (counts.get(c.id) || 0),
      ),
    };
  });
  const size = 12;
  page = Math.max(0, Math.min(page, Math.ceil(entries.length / size) - 1));
  const rows = chunks(
    entries
      .slice(page * size, (page + 1) * size)
      .map(({ key }) => btn(category(key), "home:" + key + ":0")),
  );
  const nav = [];
  if (page) nav.push(btn("← Previous", "home::" + (page - 1)));
  if ((page + 1) * size < entries.length)
    nav.push(btn("More →", "home::" + (page + 1)));
  if (nav.length) rows.push(nav);

  // Rebuild whole sections so UTF-16 entity offsets always match the final text.
  for (const [limit, compact] of [
    [2, false],
    [1, false],
    [0, false],
    [2, true],
    [1, true],
    [0, true],
  ]) {
    let text = "🌱 Noggin · Home";
    const entities = [{ type: "bold", offset: 0, length: text.length }];
    if (!all.length)
      text += "\n\nSend a thought, link or photo to start your inbox.";
    if (!entries.length) text += "\n\nShow categories again with /categories.";
    for (const [i, { heading, previews, children }] of entries.entries()) {
      const body =
        (previews.length ? previews.slice(0, limit).join("") : empty) +
        (compact && children.length
          ? "\n  ↳ " +
            children.length +
            (children.length === 1 ? " subcategory" : " subcategories")
          : children.join(""));
      if (
        compact &&
        !limit &&
        text.length + heading.length + body.length > 4070
      ) {
        text += "\n\n+" + (entries.length - i) + " more";
        break;
      }
      entities.push({
        type: "bold",
        offset: text.length + 2,
        length: heading.length,
      });
      text += "\n\n" + heading + body;
    }
    if (text.length < 4096) return [text, rows, { entities }];
  }
}
export function nudgeSlot(settings, date) {
  const { day, minute } = local(date, settings.timezone);
  const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const start = minutes(settings.quietEnd),
    stop = minutes(settings.quietStart);
  const span = (stop - start + 1440) % 1440 || 1440,
    elapsed = (minute - start + 1440) % 1440;
  if (!settings.nudges || elapsed >= span) return null;
  const index = Math.floor((elapsed * settings.nudges) / span);
  const offset = elapsed - Math.ceil((index * span) / settings.nudges);
  return {
    day,
    index,
    due: offset === Math.min(30, Math.floor(span / settings.nudges / 2)),
  };
}
export function createBot(service, env, call) {
  const appUrl = (env.PUBLIC_BASE_URL || "http://localhost:8080").replace(
    /\/$/,
    "",
  );
  const launch = appUrl.startsWith("https://")
    ? { text: "Open Noggin", web_app: { url: appUrl } }
    : null;
  async function setMenu() {
    if (launch)
      await call("setChatMenuButton", {
        menu_button: { type: "web_app", ...launch },
      });
  }
  async function registerCommands() {
    await call("setMyCommands", {
      commands: menus.filter(({ command }) => command !== "users"),
    });
    for (const id of service.admins)
      await call("setMyCommands", {
        scope: { type: "chat", chat_id: id },
        commands: menus,
      }).catch(() => {});
  }
  const send = (id, text, keyboard = [], extra = {}) =>
    call("sendMessage", {
      chat_id: id,
      text: extra.parse_mode ? text : text.slice(0, 4096),
      reply_markup: { inline_keyboard: keyboard },
      link_preview_options: { is_disabled: true },
      ...extra,
    });
  const notify = (ids, ...args) =>
    Promise.allSettled(ids.map((id) => send(id, ...args)));
  service.events.on(
    "budget",
    () =>
      void notify(
        service.admins,
        "Noggin reached this month’s estimated AI budget. Local sorting is on.",
      ),
  );
  function listCard(s, type, page = 0, token) {
    const shop = type === "shop",
      items = s.list(shop ? "shopping" : "todo");
    const checked = (x) => (shop ? x.checked : x.state === "done");
    page = Math.max(0, Math.min(page, Math.ceil(items.length / 10) - 1));
    const rows = items
      .slice(page * 10, page * 10 + 10)
      .map((x) => [
        btn(
          (checked(x) ? "☑ " : "◯ ") + (shop ? x.text : x.title).slice(0, 48),
          shop
            ? "tick:" + x.item + ":" + x.id + ":" + page
            : "toggle:" + x.id + ":" + page,
        ),
        btn("↗", "inspect:" + (x.item || x.id)),
      ]);
    const more = (p) => "listpage:" + type + ":" + p;
    if (items.length > 10)
      rows.push([
        ...(page ? [btn("←", more(page - 1))] : []),
        ...(page * 10 + 10 < items.length ? [btn("→", more(page + 1))] : []),
      ]);
    rows.push(
      [btn("＋ Add", "add:" + type), btn("Clear ticked", "clear:" + type)],
      ...undo(token),
    );
    return [
      (shop ? "🛒 Shopping" : "✅ To-do") +
        " · " +
        items.filter((x) => !checked(x)).length +
        " left" +
        (items.length ? "" : "\nYour list is clear."),
      rows,
    ];
  }
  function nowCard(s, token) {
    const x = s.list("todo").find((t) => t.state === "now");
    const rows = [
      [btn("Choose a task", "pile"), btn("You choose", "choose")],
      ...undo(token),
    ];
    if (!x)
      return [
        "☀️ A little breathing room. Pick a task or send me a new one.",
        rows,
      ];
    const left = Math.ceil(
      ((x.short ? 5 : x.minutes) * 60000 + x.started - Date.now()) / 60000,
    );
    const steps = (x.tiny || []).map((e, i) => [
      btn((e.checked ? "☑ " : "◯ ") + e.text, "step:" + x.id + ":" + i),
    ]);
    return [
      "☀️ One Thing\n\n" +
        x.title +
        "\n\n" +
        (left > 0
          ? (x.short ? "Just start · " : "") + left + " min left"
          : "Keep going?"),
      [
        ...steps,
        ...(left <= 0 ? [[btn("Keep going", "resume:" + x.id)]] : []),
        ...controls(x.id),
        ...rows,
      ],
    ];
  }
  const edit = (id, mid, text, rows, extra = {}) =>
    call("editMessageText", {
      chat_id: id,
      message_id: mid,
      text: text.slice(0, 4096),
      reply_markup: { inline_keyboard: rows },
      link_preview_options: { is_disabled: true },
      ...extra,
    });
  async function show(s, id, type, mid, page = 0, token) {
    const card =
      type === "now" ? nowCard(s, token) : listCard(s, type, page, token);
    const old = s.bot(type);
    if (old?.mid && old.mid !== mid) {
      try {
        await call("deleteMessage", { chat_id: id, message_id: old.mid });
      } catch {
        mid ||= old.mid;
      }
    }
    let result;
    if (mid) {
      try {
        result = await edit(id, mid, ...card);
      } catch {
        mid = undefined;
      }
    }
    if (!mid) result = await send(id, ...card);
    s.bot(type, {
      mid: mid || result.message_id,
      page,
      token,
      expires: Date.now() + 600000,
      signature: signature(card),
    });
  }
  const pin = (id, mid) =>
    call("pinChatMessage", {
      chat_id: id,
      message_id: mid,
      disable_notification: true,
    });
  const artifacts = artifactBot({
    service,
    call,
    send,
    edit,
    pin,
    appUrl,
    btn,
    chunks,
  });
  async function updateHome(id, { kind, page, repin } = {}) {
    if (id.startsWith("dev-") || service.user(id)?.status !== "approved")
      return;
    const s = service.scoped(id);
    const card = homeCard(await s.items(), kind, page, s.categories());
    if (launch) card[1].push([launch]);
    const hash = signature(card);
    const live = s.bot("home");
    if (live?.mid) {
      try {
        if (live.signature !== hash) {
          await edit(id, live.mid, ...card);
          s.bot("home", { mid: live.mid, signature: hash });
        }
        // An explicit /home can restore a lost pin even with no new captures.
        if (repin) await pin(id, live.mid);
        return;
      } catch (err) {
        // Permission, network and rate limit errors must never duplicate a card.
        if (
          !/message.*not found|message.*(?:can't|cannot|can’t) be edited|message_id_invalid/i.test(
            err.message,
          )
        )
          return;
      }
    }
    s.me();
    const [text, rows, extra] = card;
    const { message_id: mid } = await send(id, text, rows, {
      ...extra,
      disable_notification: true,
    });
    s.bot("home", { mid, signature: hash });
    await pin(id, mid).catch(() => {});
  }
  // A startup sync, a button tap and a change event can race in the same chat.
  const homes = new Map();
  async function home(id, view) {
    id = String(id);
    const previous = homes.get(id) || Promise.resolve();
    const job = previous.catch(() => {}).then(() => updateHome(id, view));
    homes.set(id, job);
    try {
      await job;
    } finally {
      if (homes.get(id) === job) homes.delete(id);
    }
  }
  async function syncHomes() {
    for (const id of service.recipients()) await home(id).catch(() => {});
  }
  async function refreshCards(id) {
    if (service.user(id)?.status !== "approved") return;
    const s = service.scoped(id);
    for (const type of ["shop", "todo", "now"]) {
      const live = s.bot(type);
      if (!live) continue;
      const { mid, page, expires } = live,
        token = expires > Date.now() ? live.token : null;
      const card =
        type === "now" ? nowCard(s, token) : listCard(s, type, page, token);
      if (signature(card) !== live.signature) {
        await edit(id, mid, ...card);
        s.bot(type, { ...live, signature: signature(card) });
      }
    }
  }
  async function refresh(id) {
    await Promise.all([home(id), refreshCards(id)]);
  }
  const debounce = new Map();
  service.events.on("change", (id, source) => {
    if (source === "settings") return;
    id = String(id);
    if (id.startsWith("dev-")) return;
    clearTimeout(debounce.get(id));
    debounce.set(
      id,
      setTimeout(() => {
        debounce.delete(id);
        refresh(id).catch(() => {});
      }, 1200).unref(),
    );
  });
  async function handle(update) {
    const cb = update.callback_query,
      m = cb?.message || update.message,
      from = cb?.from || m?.from;
    if (cb)
      await call("answerCallbackQuery", { callback_query_id: cb.id }).catch(
        () => {},
      );
    if (
      !m ||
      m.chat.type !== "private" ||
      String(m.chat.id) !== String(from?.id) ||
      from.is_bot
    )
      return;
    const id = String(from.id),
      mid = cb && !cb.data?.startsWith("inspect:") ? m.message_id : undefined;
    const say = (...args) => send(id, ...args);
    const reply = (...args) => (mid ? edit(id, mid, ...args) : say(...args));
    const raw = (cb ? "" : m.text || m.caption || "").trim();
    const [action, a, b, c] = cb?.data?.split(":") || [];
    try {
      service.check(raw);
      let u = service.user(id);
      if (/^\/start\b/.test(raw) && !u) {
        u = service.register(id, from.first_name || "Friend");
        if (u.status === "pending")
          await notify(
            service.admins,
            "🌱 " + u.name + " (" + id + ") wants to join Noggin.",
            [[btn("Approve", "approve:" + id), btn("Decline", "block:" + id)]],
          );
      }
      if (u?.status !== "approved")
        return await say(
          !u
            ? "Send /start to join Noggin."
            : u.status === "pending"
              ? "Your request is with an admin. I’ll let you know when you’re in."
              : "This account isn’t connected. Please ask an admin.",
        );
      const s = service.scoped(id);
      if (m.pinned_message) {
        const pinned = m.pinned_message.message_id;
        const key = s.bot("reply" + pinned)?.artifact;
        if (key) {
          const live = s.bot("artifact:" + key);
          if (live?.mid === pinned && !live.pinned) {
            s.bot("artifact:" + key, { ...live, pinned: true });
            await s.patch(key, { pinned: true });
          }
        }
        return;
      }
      const cmd = raw.match(/^\/(\w+)(?:@\w+)?\b/i)?.[1]?.toLowerCase();
      const arg = raw.replace(/^\/\S+\s*/, "");
      const prompt =
        !cb &&
        m.reply_to_message &&
        s.bot("reply" + m.reply_to_message.message_id);
      const ask = async (text, target) => {
        const r = await say(text, [], {
          reply_markup: { force_reply: true, selective: true },
        });
        s.bot("reply" + r.message_id, target);
      };
      const media = m.voice || m.audio || m.photo?.at(-1) || m.document;
      async function detail(x, token, heading = "") {
        if (x.kind === "artifact") return artifacts.open(id, x.id);
        const key = x.id;
        const rows = [
          [
            btn("↗ Move", "move:" + key),
            btn(label(x.kind), "fix:" + key),
            btn("✏️ Edit", "edit:" + key),
          ],
        ];
        if (x.kind === "recipe")
          rows.push([btn("＋ Ingredients to shopping", "ingredients:" + key)]);
        if (x.url) rows.push([{ text: "Open link ↗", url: x.url }]);
        if (x.file)
          rows.push([
            btn(
              x.file.audio ? "▶ Play voice note" : "View image",
              "file:" + key,
            ),
          ]);
        if (x.kind === "task")
          rows.push(
            [
              btn("Focus now", "nowtask:" + key),
              btn("Next", "next:" + key),
              btn("Later", "later:" + key),
            ],
            [btn("⏱ " + x.minutes + " min · Change", "estimate:" + key)],
            ...controls(key),
          );
        rows.push(
          [
            btn(x.pinned ? "Unpin" : "Pin", "pin:" + key),
            btn(x.archived ? "Restore" : "Archive", "archive:" + key),
            btn("Delete", "delete:" + key),
          ],
          ...undo(token),
        );
        if (s.bot("intro")) rows.push([btn("Open the app · 3 of 3", "login")]);
        const text =
          x.kind === "shopping"
            ? x.entries.map((e) => e.text).join(", ")
            : x.kind === "recipe"
              ? [
                  x.title,
                  ...x.ingredients.map((e) => "• " + e),
                  ...x.steps,
                ].join("\n")
              : x.body;
        const preview = x.description ? "\n" + x.description : "";
        const { category, path } = locationOf(s.categories(), x);
        const r = await reply(
          category.emoji +
            " " +
            path +
            (x.archived ? " · 📦 Archived" : "") +
            (token && heading ? " · " + heading : "") +
            "\n\n" +
            (text + preview).slice(0, 3900),
          rows,
        );
        s.bot("reply" + (mid || r.message_id), { key });
        s.bot("lastItem", key);
      }
      async function results(query, page = 0) {
        const all = await s.items(query);
        const tree = s.categories();
        const rows = all
          .slice(page * 8, page * 8 + 8)
          .map((x) => [
            btn(
              (x.archived ? "📦 " : "") +
                locationOf(tree, x).category.emoji +
                " " +
                shortTitle(x),
              "open:" + x.id,
            ),
            ...(x.archived
              ? [btn("Restore", "restoreFound:" + x.id + ":" + page)]
              : []),
          ]);
        const nav = [];
        if (page) nav.push(btn("←", "page:" + (page - 1)));
        if (all.length > page * 8 + 8) nav.push(btn("→", "page:" + (page + 1)));
        if (nav.length) rows.push(nav);
        rows.push([btn("🔍 Find", "find"), btn("Lists", "list")]);
        const r = await reply(
          all.length
            ? query
              ? "🔍 Found " + all.length
              : "📥 Inbox"
            : "Nothing here yet. Try a different word.",
          rows,
        );
        s.bot("search" + (mid || r.message_id), query);
      }
      if (
        !media &&
        !m.forward_origin &&
        (await categoryChat({
          s,
          action,
          a,
          b,
          c,
          cmd,
          arg,
          raw,
          prompt,
          mid,
          ask,
          // Keep the live widget intact while the picker is open.
          reply:
            action === "move" && s.bot("reply" + mid)?.artifact ? say : reply,
          detail,
          edit: (message, ...args) => edit(id, message, ...args),
          replying: m.reply_to_message?.message_id,
        }))
      )
        return;
      const detect = !m.forward_origin && !prompt && !cb && !cmd;
      if (
        await artifacts.handle({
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
          detect: !media && detect,
        })
      )
        return;
      const op = action || cmd;
      if (op === "home")
        return await home(id, {
          kind: a,
          page: Number.parseInt(b, 10) || 0,
          repin: !cb,
        });
      if (op === "start") await home(id).catch(() => {});
      if (op === "start" && arg === "login")
        return await reply("Ready to open Noggin?", [
          [btn("Get my sign-in link", "login")],
        ]);
      if (op === "start") return await reply(...startCard);
      if (op === "intro") {
        s.bot("intro", true);
        return await reply(
          "✍️ Try it · 2 of 3\nSend me something like “buy oat milk”. I’ll keep it in your inbox.",
          [[btn("Open the app · 3 of 3", "login")]],
        );
      }
      if (op === "login") {
        s.bot("intro", false);
        const url = appUrl + "/auth/magic?token=" + service.issue(id, "magic");
        const rows = [[{ text: "Open in browser ↗", url }]];
        if (launch) rows.unshift([launch]);
        return await say(
          "🌱 Your private browser link works once for 15 minutes. Please keep it to yourself.",
          rows,
        );
      }
      if (op === "help") return await reply(help, menu);
      if (op === "users") {
        const users = service.users(id);
        return await reply(
          "Noggin friends\n" +
            users.map((x) => x.name + " · " + x.status).join("\n"),
          users
            .filter((x) => !service.admins.includes(x.id))
            .map((x) => [
              btn(x.name + " · Approve", "approve:" + x.id),
              btn("Block", "block:" + x.id),
            ]),
        );
      }
      if (["approve", "block"].includes(action)) {
        service.moderate(id, a, action === "approve" ? "approved" : "blocked");
        if (action === "approve") {
          await send(a, ...startCard);
          await home(a).catch(() => {});
        }
        return await reply(
          action === "approve" ? "Welcome sent 🌱" : "Access closed.",
          [[btn("Manage friends", "users")]],
        );
      }
      if (cmd === "archive" || action === "archpage")
        return await reply(...archiveCard(s.archive(), Number(a) || 0));
      if (action === "restore" || action === "restoreFound") {
        await s.patch(a, { archived: false });
        if (action === "restoreFound")
          return await results(s.bot("search" + mid) || "", Number(b) || 0);
        return await reply(
          ...archiveCard(s.archive(), Number(b) || 0, "Restored 🌱"),
        );
      }
      if (action === "restoreAsk") {
        const auto = a === "auto";
        return await reply(
          auto
            ? "Restore all auto-archived items? Things you archived yourself will stay here."
            : "Restore everything in Archive, including things you archived yourself and cleared lists?",
          [
            [
              btn("Cancel", "archpage:" + b),
              btn("Restore all", "restoreAll:" + a),
            ],
          ],
        );
      }
      if (action === "restoreAll") {
        const { count } = s.restoreArchive({ scope: a });
        return await reply(
          ...archiveCard(
            s.archive(),
            0,
            "Restored " + count + (count === 1 ? " item." : " items."),
          ),
        );
      }
      if (action === "tz" || action === "quiet")
        return await ask(
          action === "tz"
            ? "Reply with your timezone, e.g. America/Chicago."
            : "Reply with quiet hours, e.g. 21:00 08:00.",
          { setting: action },
        );
      if (
        op === "settings" ||
        action === "set" ||
        action === "undoArchive" ||
        prompt?.setting
      ) {
        let g = u.settings,
          notice = "",
          batch;
        if (action === "set") {
          const choice =
            a === "autoArchive"
              ? archiveAges.find((age) => String(age) === b)
              : a === "nudges"
                ? Number(b)
                : b;
          ensure(choice !== undefined);
          const updated = s.settings({ [a]: choice });
          g = updated.settings;
          if (updated.sweep) {
            notice = sweepNotice(updated.sweep.count);
            batch = updated.sweep.batchId;
          }
        }
        if (action === "undoArchive") {
          s.restoreArchive({ scope: "batch", batchId: a });
          notice = "Restored 🌱";
        }
        if (prompt?.setting)
          g = s.settings(
            prompt.setting === "tz"
              ? { timezone: raw }
              : {
                  quietStart: raw.split(/\s+/)[0],
                  quietEnd: raw.split(/\s+/)[1] || "",
                },
          ).settings;
        return await reply(
          "⚙️ Noggin · connected\nTheme · " +
            g.theme +
            "\nNudges per day · " +
            (g.nudges || "off") +
            "\nQuiet · " +
            g.quietStart +
            " – " +
            g.quietEnd +
            "\n" +
            g.timezone +
            "\n\n📦 Auto-archive · " +
            ageLabel(g.autoArchive) +
            "\n" +
            archiveHint +
            (notice ? "\n\n" + notice : ""),
          [
            ...(batch ? [[btn("↶ Undo", "undoArchive:" + batch)]] : []),
            ...chunks(
              archiveAges.map((age) =>
                btn(
                  (age === g.autoArchive ? "✓ " : "") + ageLabel(age),
                  "set:autoArchive:" + age,
                ),
              ),
              3,
            ),
            ["system", "light", "dark"].map((x) => btn(x, "set:theme:" + x)),
            [0, 1, 3, 5].map((x) =>
              btn(x ? x + "/day" : "Off", "set:nudges:" + x),
            ),
            [btn("Quiet hours", "quiet"), btn("Timezone", "tz")],
            [btn("Categories", "cat"), btn("📦 Archive", "archpage:0")],
            [btn("Open app", "login")],
          ],
        );
      }
      if (action === "undo") {
        s.undo(a);
        for (const type of ["shop", "todo", "now"]) {
          const live = s.bot(type);
          if (live?.mid === mid) return await show(s, id, type, mid, live.page);
        }
        return await reply("Undone 🌱", menu);
      }
      if (action === "add")
        return await ask(
          "Reply with " +
            (a === "shop"
              ? "groceries separated by commas."
              : "one or more things to do."),
          { kind: a === "shop" ? "shopping" : "task" },
        );
      if (action === "listpage" && ["shop", "todo"].includes(a))
        return await show(s, id, a, mid, +b);
      if (["tick", "toggle", "clear"].includes(action)) {
        if (action === "clear") ensure(["shop", "todo"].includes(a));
        const type =
          action === "clear" ? a : action === "tick" ? "shop" : "todo";
        const r =
          action === "clear"
            ? s.clear(a === "shop" ? "shopping" : "todo")
            : await s.patch(
                a,
                action === "tick" ? { entry: b } : { action: "toggle" },
              );
        return await show(s, id, type, mid, Number(c || b || 0), r.undo);
      }
      if (action === "open" || action === "inspect")
        return await detail(s.get(a));
      if (action === "edit") {
        const x = s.get(a);
        if (x.artifact) return await artifacts.open(id, a);
        for (let i = 0; i < x.body.length; i += 3500) {
          const r = await say(
            "<pre>" +
              escape(x.body.slice(i, i + 3500)) +
              "</pre>\nSend the new version as a reply.",
            [],
            { parse_mode: "HTML" },
          );
          s.bot("reply" + r.message_id, { key: a });
        }
        return;
      }
      if (action === "estimate") {
        s.get(a);
        return await reply(
          "About how long?",
          chunks(
            [5, 10, 15, 20, 30, 45, 60].map((n) =>
              btn(n + " min", "minutes:" + a + ":" + n),
            ),
          ),
        );
      }
      if (action === "minutes") {
        const r = await s.patch(a, { minutes: Number(b) });
        return await detail(r.item, r.undo, "Updated");
      }
      if (action === "file") {
        const file = s.attachment(a);
        return await call(file.audio ? "sendAudio" : "sendPhoto", {
          chat_id: id,
          file,
        });
      }
      if (action === "fix") {
        s.get(a);
        return await reply(
          "Where should this go?",
          chunks(captureKinds.map((k) => btn(label(k), "kind:" + a + ":" + k))),
        );
      }
      if (action === "delete") {
        ensure(
          s.get(a).kind !== "artifact",
          "Use the bin on the artifact to remove it.",
        );
        const r = s.remove(a);
        return await reply("Removed.", undo(r.undo));
      }
      if (
        ["kind", "pin", "archive", "ingredients", "next", "later"].includes(
          action,
        ) ||
        (prompt?.key && raw && !cb)
      ) {
        const x = s.get(a || prompt.key);
        const r = await s.patch(
          x.id,
          action === "kind"
            ? { kind: b }
            : action === "pin"
              ? { pinned: !x.pinned }
              : action === "archive"
                ? { archived: !x.archived }
                : action
                  ? { action }
                  : { body: raw },
        );
        return await detail(
          r.item,
          r.undo,
          action === "ingredients" ? "Added to shopping" : "Updated",
        );
      }
      if (action === "pile") {
        const rows = s
          .list("todo")
          .filter((x) => x.state !== "done")
          .map((x) => [
            btn(x.state + " · " + x.title.slice(0, 44), "nowtask:" + x.id),
          ]);
        return await say(
          "Take your pick",
          rows.concat([[btn("You choose", "choose")]]),
        );
      }
      if (action === "snooze") {
        s.get(a);
        s.bot("snooze", Date.now() + 30 * 60000);
        return await reply("Let’s come back to it in a bit 🌱", [
          [btn("One Thing", "now")],
        ]);
      }
      if (
        [
          "choose",
          "nowtask",
          "done",
          "skip",
          "stuck",
          "step",
          "resume",
        ].includes(action)
      ) {
        const result =
          action === "choose"
            ? await s.choose()
            : await s.patch(
                a,
                action === "step"
                  ? { step: +b }
                  : { action: action === "nowtask" ? "now" : action },
              );
        return await show(s, id, "now", mid, 0, result.undo);
      }
      if (action === "page")
        return await results(s.bot("search" + mid) || "", +a);
      if (op === "find" && (!arg || cb))
        return await ask("What are you looking for?", { find: true });
      if (op === "recent" || op === "find" || prompt?.find)
        return await results(op === "recent" ? "" : arg);
      if (op === "list") return await reply("Your lists", menu.slice(1, 2));
      if (["now", "shop", "todo"].includes(op))
        return await show(s, id, op, mid);
      if (cmd || cb) return await reply(help, menu);
      if (!media && !m.forward_origin && !prompt) {
        if (
          /^(?:what|show|open|my|shopping|grocery|to-?do).*\blist\b/i.test(
            raw,
          ) &&
          !/^(?:my )?to[ -]?do list\s*[:\n]/i.test(raw)
        )
          return await show(s, id, /to.?do/i.test(raw) ? "todo" : "shop");
        if (/^(?:what.*(?:do|focus|next|now)|one thing)[? ]*$/i.test(raw))
          return await show(s, id, "now");
        if (
          /^(?:find |search |show me |what[’'s ]|where |links? from |that .+ recipe)|[’']s (number|phone|email)|\?$/i.test(
            raw,
          )
        )
          return await results(raw);
      }
      let buffer;
      if (media) {
        ensure(media.file_size <= 20971520, "Please send a file under 20 MB.");
        buffer = await call("download", { file_id: media.file_id });
      }
      const r = await s.capture(
        { body: raw, kind: prompt?.kind },
        buffer,
        !!media && detect,
      );
      // Creation already queued the live card. Opening it again would resend it.
      if (r.item.kind === "artifact")
        return await artifacts.flush(id, r.item.id);
      s.bot("original" + m.message_id, r.item.id);
      if (r.items) {
        s.bot("lastItem", r.item.id);
        return await say(
          "✅ Added " +
            r.items.length +
            " tasks\n" +
            r.items.map((x) => "• " + x.title).join("\n"),
          [
            ...chunks(
              r.items.map((x, i) => btn("Open " + (i + 1), "inspect:" + x.id)),
              4,
            ),
            ...undo(r.undo),
          ],
        );
      }
      return await detail(
        r.item,
        r.undo,
        r.item.kind === "shopping" ? "Added to shopping" : "Saved",
      );
    } catch (err) {
      if (err.status === 422 && !cb)
        await call("deleteMessage", {
          chat_id: id,
          message_id: m.message_id,
        }).catch(() => {});
      await say(
        err.public
          ? err.message
          : "I couldn’t do that just now. Please try again or send /help.",
      ).catch(() => {});
    }
  }
  async function tick(date = new Date()) {
    for (const id of service.recipients()) {
      if (id.startsWith("dev-")) continue;
      try {
        const s = service.scoped(id),
          slot = nudgeSlot(s.me().settings, date);
        if (s.bot("now")) await refreshCards(id);
        if (!slot) continue;
        const last = s.bot("last"),
          snooze = s.bot("snooze");
        if (
          snooze
            ? snooze > date.getTime()
            : !slot.due || last === slot.day + slot.index
        )
          continue;
        const x = s.list("todo").find((t) => t.state === "now");
        if (!x) continue;
        s.bot("last", slot.day + slot.index);
        s.bot("snooze", 0);
        await send(id, "🌱 A little space for “" + x.title + "”?", [
          [
            btn("Done", "done:" + x.id),
            btn("Stuck", "stuck:" + x.id),
            btn("Snooze", "snooze:" + x.id),
          ],
        ]);
      } catch {}
    }
  }
  return { handle, tick, refresh, syncHomes, setMenu, registerCommands };
}
export async function poll(service, env) {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    console.info("Telegram disabled. Set TELEGRAM_BOT_TOKEN to start the bot.");
    return;
  }
  const base = "https://api.telegram.org/bot" + token + "/";
  async function call(method, params) {
    const signal = AbortSignal.timeout(40000);
    if (method === "download") {
      const file = await call("getFile", params);
      const response = await fetch(
        "https://api.telegram.org/file/bot" + token + "/" + file.file_path,
        { signal },
      );
      if (!response.ok) throw Error();
      return Buffer.from(await response.arrayBuffer());
    }
    let body,
      headers = {};
    if (params.file) {
      const f = params.file;
      body = new FormData();
      body.append("chat_id", params.chat_id);
      body.append(
        f.audio ? "audio" : "photo",
        new Blob([f.buffer], { type: f.mime }),
        "capture." + f.ext,
      );
    } else {
      body = JSON.stringify(params);
      headers["content-type"] = "application/json";
    }
    const r = await (
      await fetch(base + method, { method: "POST", headers, body, signal })
    ).json();
    if (!r.ok) {
      if (
        method === "editMessageText" &&
        r.description?.includes("not modified")
      )
        return true;
      throw Error(r.description);
    }
    return r.result;
  }
  const bot = createBot(service, env, call);
  void bot
    .setMenu()
    .catch(() => console.warn("Could not set the Telegram menu button."));
  void bot.syncHomes().catch(() => {});
  setInterval(() => bot.tick().catch(() => {}), 60000);
  let offset = 0,
    registered = false;
  console.info("Starting Noggin Telegram polling.");
  for (;;)
    try {
      if (!registered) {
        await bot.registerCommands();
        registered = true;
      }
      const batch = await call("getUpdates", {
        offset,
        timeout: 25,
        allowed_updates: ["message", "callback_query"],
      });
      for (const update of batch) {
        await bot.handle(update);
        offset = update.update_id + 1;
      }
    } catch {
      console.warn("Telegram unavailable. Retrying shortly.");
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
}
