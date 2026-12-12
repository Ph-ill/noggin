import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createService } from "../server/service.js";
import { createBot, homeCard } from "../server/bot.js";
import { inbox } from "../shared/inbox.js";
import { setup } from "./api-fixture.js";

const day = 86400000;
const start = Date.UTC(2026, 2, 1);
const settle = () => new Promise((resolve) => setImmediate(resolve));
async function fixture(t) {
  let now = start;
  const app = await setup(
    t,
    {},
    {
      now: () => now,
      preview: async () => ({ title: "Bluebell walks" }),
      sweepInterval: 500,
    },
  );
  return {
    ...app,
    s: app.service.scoped(1),
    other: app.service.scoped(2),
    advance: (ms) => (now += ms),
  };
}

function telegram({ service, env }) {
  const calls = [];
  const bot = createBot(service, env, async (method, data) => {
    const result = { method, message_id: calls.length + 1, ...data };
    calls.push(result);
    return result;
  });
  async function send(id, text, data, mid = 99) {
    const message = {
      message_id: mid,
      text,
      chat: { type: "private", id },
      from: { id },
    };
    await bot.handle(
      data
        ? { callback_query: { message, from: message.from, data } }
        : { message },
    );
    return calls.at(-1);
  }
  return {
    calls,
    bot,
    send,
    tap: (data, mid, id = 1) => send(id, "", data, mid),
  };
}
const buttons = (card) => card.reply_markup.inline_keyboard.flat();
const action = (card, pattern) => {
  const button = buttons(card).find((b) => pattern.test(b.text));
  assert.ok(button, "Missing button " + pattern);
  return button.callback_data;
};

test("settings accept only the six ages and report even an empty first sweep", async (t) => {
  const { api, service } = await fixture(t);
  assert.equal((await api(1, "/me")).settings.autoArchive, "never");
  for (const autoArchive of [
    null,
    0,
    2,
    30,
    1.5,
    -1,
    "1",
    "Never",
    true,
    [],
    {},
  ])
    await api(1, "/me", "PATCH", { autoArchive }, 400);
  for (const autoArchive of [1, 3, 7, 14, 28, "never"]) {
    const result = await api(1, "/me", "PATCH", { autoArchive });
    assert.equal(result.settings.autoArchive, autoArchive);
    assert.deepEqual(
      result.sweep,
      autoArchive === "never" ? undefined : { count: 0 },
    );
    assert.equal(service.user(1).settings.autoArchive, autoArchive);
    assert.equal(service.user(2).settings.autoArchive, "never");
  }
});

for (const age of [1, 3, 7, 14, 28])
  test(
    "age threshold of " + age + " day(s) uses the last activity",
    async (t) => {
      const { s, advance } = await fixture(t);
      const { item } = await s.capture({ kind: "note", body: "Bluebells" });
      advance(age * day);
      assert.deepEqual(s.settings({ autoArchive: age }).sweep, { count: 0 });
      advance(1);
      assert.equal(s.sweep().count, 1);
      assert.equal(s.get(item.id).archivedAt, start + age * day + 1);
      await s.patch(item.id, { archived: false });
      advance(age * day - 1);
      await s.patch(item.id, { body: "Bluebells in the woods" });
      advance(day / 2);
      assert.equal(s.sweep().count, 0);
      advance(age * day);
      assert.equal(s.sweep().count, 1);
    },
  );

test("protect open tasks, mixed shopping, unfinished widgets, both kinds of pin and running routines", async (t) => {
  const { s, advance } = await fixture(t);
  const save = async (kind, body) => (await s.capture({ kind, body })).item;
  const widget = async (type, title, items) =>
    (await s.createArtifact({ type, title, items })).item;
  const task = await save("task", "Call Sam");
  const done = await save("task", "Return books");
  await s.patch(done.id, { action: "done" });
  const milk = await save("shopping", "Milk, Eggs");
  await s.patch(milk.id, { entry: milk.entries[0].id });
  const apples = await save("shopping", "Apples, Pears");
  for (const e of apples.entries) await s.patch(apples.id, { entry: e.id });
  const pinned = await save("note", "A favourite");
  await s.patch(pinned.id, { pinned: true });
  const note = await save("note", "Summer plans");
  const link = await save("link", "https://example.org/walks");
  const pin = await widget("card", "Directions");
  await s.patch(pin.id, { pinned: true });
  const live = await widget("tracker", "Books");
  s.bot("artifact:" + live.id, { mid: 98, pinned: true });
  const routine = await widget("routine", "Morning", "Stretch 2 min");
  await s.mutateArtifact(routine.id, { op: "start" });
  const packing = await widget("packing", "Camp", "Tent");
  const todo = await widget("checklist", "Moving", "Boxes");
  const finished = await widget("checklist", "Trip", "Tickets");
  await s.mutateArtifact(finished.id, { op: "tick", index: 0 });
  advance(30 * day);
  assert.equal(s.sweep().count, 0);
  const { count, batchId } = s.settings({ autoArchive: 28 }).sweep;
  assert.equal(count, 5);
  for (const x of [note, link, apples, done, finished]) {
    const saved = s.get(x.id);
    assert.ok(saved.archived);
    assert.equal(saved.archivedBy, "auto");
    assert.equal(saved.archiveBatch, batchId);
  }
  for (const x of [task, milk, pinned, pin, live, routine, packing, todo])
    assert.ok(!s.get(x.id).archived);
  assert.deepEqual(
    s.list("todo").map((x) => x.id),
    [task.id],
  );
  assert.deepEqual(
    s.list("shopping").map((x) => x.item),
    [milk.id, milk.id],
  );
  await s.patch(pin.id, { pinned: false });
  await s.mutateArtifact(routine.id, { op: "pause" });
  assert.equal(s.sweep().count, 0);
  advance(29 * day);
  assert.equal(s.sweep().count, 2);
});

test("API keeps archives searchable, off active views and isolated across batch, single and bulk restore", async (t) => {
  const { s, other, api, advance, service } = await fixture(t);
  const { id: categoryId } = s.createCategory({ name: "Garden" }).category;
  const { id: subcategoryId } = s.createCategory({
    name: "Spring",
    parentId: categoryId,
  }).category;
  const { item } = await s.capture({
    body: "Bluebell seeds",
    categoryId,
    subcategoryId,
  });
  const { item: manual } = await s.capture({
    body: "Garden tools",
    kind: "note",
  });
  await s.patch(manual.id, { archived: true });
  const { item: task } = await s.capture({ body: "Call Sam", kind: "task" });
  await s.patch(task.id, { action: "done" });
  s.clear("todo");
  const { item: foreign } = await other.capture({
    body: "Other garden",
    kind: "note",
  });
  advance(5 * day);
  const { item: newer } = await s.capture({ body: "Daffodils", kind: "note" });
  advance(3 * day);
  const changes = [];
  service.events.on("change", (id) => changes.push(id));
  const { sweep } = await api(1, "/me", "PATCH", { autoArchive: 7 });
  assert.equal(sweep.count, 1);
  assert.deepEqual(changes, ["1"]);
  assert.ok(!other.get(foreign.id).archived);
  assert.deepEqual(
    (await api(1, "/items")).map((x) => x.id),
    [newer.id],
  );
  for (const filter of [
    "categoryId=" + categoryId,
    "subcategoryId=" + subcategoryId,
    "kind=task",
  ])
    assert.deepEqual(await api(1, "/items?" + filter), []);
  const all = await api(1, "/items?includeArchived=true");
  assert.equal(inbox(all, s.categories()).all.length, 1);
  assert.doesNotMatch(
    homeCard(all, undefined, 0, s.categories())[0],
    /Bluebell/,
  );
  const [match] = await api(1, "/items?q=bluebell");
  assert.ok(match.archived);
  assert.equal(match.archivedBy, "auto");
  assert.deepEqual(await api(2, "/archive"), []);
  await api(2, "/items/" + item.id, "PATCH", { archived: false }, 404);
  const restore = (user, body, status = 200) =>
    api(user, "/archive/restore", "POST", body, status);
  const batch = { scope: "batch", batchId: sweep.batchId };
  await restore(2, batch, 404);
  await restore(1, {}, 400);
  await restore(1, { scope: "all", user_id: "2" }, 400);
  assert.equal((await restore(2, { scope: "all" })).count, 0);
  assert.ok(s.get(item.id).archived);
  advance(5 * day);
  assert.equal(s.sweep().count, 1);
  assert.deepEqual(
    (await api(1, "/archive")).map((x) => x.id),
    [newer.id, item.id, task.id, manual.id],
  );
  assert.equal((await restore(1, batch)).count, 1);
  assert.equal(s.get(item.id).subcategoryId, subcategoryId);
  assert.equal(s.get(item.id).categoryId, categoryId);
  assert.equal(s.get(item.id).archiveBatch, undefined);
  assert.equal(s.sweep().count, 0);
  await restore(1, batch, 404);
  assert.equal((await restore(1, { scope: "auto" })).count, 1);
  assert.ok(s.archive().every((x) => x.archivedBy === "manual"));
  await api(1, "/items/" + manual.id, "PATCH", { archived: false });
  assert.equal((await restore(1, { scope: "all" })).count, 1);
  assert.equal(s.list("todo")[0].state, "done");
  assert.equal(s.sweep().count, 0);
  assert.equal(s.archive().length, 0);
  assert.deepEqual(other.get(foreign.id).body, "Other garden");
  assert.ok(!other.get(foreign.id).archived);
});

test("Telegram edits settings, batch Undo, paged Archive, Find and confirmed restores in place", async (t) => {
  const app = await fixture(t);
  const { s, other, advance, api } = app;
  const { bot, calls, tap, send } = telegram(app);
  await bot.registerCommands();
  assert.ok(
    calls.every((c) => c.commands.some((x) => x.command === "archive")),
  );
  assert.match((await send(1, "/help")).text, /\/archive/);
  for (let n = 0; n < 8; n++)
    await s.capture({ body: "Bluebell " + n, kind: "note" });
  const { item: b } = await other.capture({
    body: "Private garden",
    kind: "note",
  });
  advance(10 * day);
  const settings = await send(1, "/settings");
  const mid = settings.message_id;
  assert.equal(
    buttons(settings).filter((b) =>
      b.callback_data.startsWith("set:autoArchive:"),
    ).length,
    6,
  );
  await tap("set:autoArchive:07", mid);
  assert.equal(s.me().settings.autoArchive, "never");
  const card = await tap(action(settings, /^7 days$/), mid);
  assert.equal(card.method, "editMessageText");
  assert.equal(card.message_id, mid);
  assert.match(card.text, /Archived 8 older items/);
  assert.equal((await api(1, "/me")).settings.autoArchive, 7);
  const undo = action(card, /Undo/);
  await tap(undo, mid, 2);
  assert.equal(s.archive().length, 8);
  assert.ok(!other.get(b.id).archived);
  assert.match((await tap(undo, mid)).text, /Restored/);
  assert.equal(s.sweep().count, 0);
  advance(9 * day);
  s.sweep();
  assert.doesNotMatch(JSON.stringify(await send(1, "/recent")), /Bluebell/);
  const archive = await send(1, "/archive");
  assert.match(archive.text, /1 of 2/);
  const page = await tap(action(archive, /Older/), archive.message_id);
  assert.match(page.text, /2 of 2/);
  assert.equal(page.message_id, archive.message_id);
  const restore = action(page, /^Restore ·/);
  await tap(restore, mid, 2);
  assert.equal(s.archive().length, 8);
  const updated = await tap(restore, archive.message_id);
  assert.equal(updated.message_id, archive.message_id);
  assert.equal(s.archive().length, 7);
  const found = await send(1, "/find Bluebell");
  assert.match(JSON.stringify(found.reply_markup), /📦/);
  const result = await tap(action(found, /^Restore$/), found.message_id);
  assert.equal(result.message_id, found.message_id);
  assert.equal(s.archive().length, 6);
  const ask = await tap(action(updated, /^Restore all$/), archive.message_id);
  assert.match(ask.text, /everything in Archive/);
  assert.equal(s.archive().length, 6);
  const confirm = action(ask, /Restore all/);
  await tap("set:autoArchive:1", mid, 2);
  assert.ok(other.get(b.id).archived);
  await tap(confirm, mid, 2);
  assert.equal(s.archive().length, 6);
  assert.ok(!other.get(b.id).archived);
  const empty = await tap(confirm, archive.message_id);
  assert.match(empty.text, /empty/);
  assert.equal(empty.message_id, archive.message_id);
  assert.equal(s.sweep().count, 0);
  assert.deepEqual(s.archive(), []);
});

test("periodic sweep and restore each update SSE, pinned Home, list and live widget once", async (t) => {
  const app = await fixture(t);
  const { s, other, advance, service, base, api } = app;
  const list = (await s.capture({ body: "Pears", kind: "shopping" })).item;
  await s.patch(list.id, { entry: list.entries[0].id });
  await s.capture({ body: "Garden notes", kind: "note" });
  const foreign = (await other.capture({ body: "Other fruit", kind: "note" }))
    .item;
  s.settings({ autoArchive: 1 });
  service.maintain();
  const { send, calls } = telegram(app);
  const { item } = await s.createArtifact({
    type: "card",
    title: "Pottery class",
  });
  await settle();
  await send(1, "/home");
  await send(1, "/shop");
  const home = s.bot("home").mid,
    shop = s.bot("shop").mid,
    artifact = s.bot("artifact:" + item.id).mid;
  const response = await fetch(base + "/api/v1/events", {
    headers: { Authorization: "Bearer " + service.issue(1) },
  });
  const reader = response.body.getReader();
  t.after(() => reader.cancel());
  const event = async () =>
    new TextDecoder().decode((await reader.read()).value);
  assert.match(await event(), /: ready/);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const changes = [];
  service.events.on("change", (id) => changes.push(id));
  const edits = (mid) =>
    calls.filter((c) => c.message_id === mid && c.method === "editMessageText");
  async function flush() {
    t.mock.timers.tick(1300);
    await settle();
  }
  advance(2 * day);
  service.maintain();
  await flush();
  assert.equal(await event(), "data: changed\n\n");
  assert.deepEqual(changes, ["1"]);
  assert.equal(s.archive().length, 3);
  assert.ok(!other.get(foreign.id).archived);
  assert.equal(edits(home).length, 1);
  assert.doesNotMatch(edits(home)[0].text, /Pears|Garden|Pottery/);
  assert.equal(edits(shop).length, 1);
  assert.doesNotMatch(JSON.stringify(edits(shop)), /Pears/);
  assert.equal(edits(artifact).length, 1);
  assert.match(edits(artifact)[0].text, /Archived/);
  advance(500);
  service.maintain();
  await flush();
  assert.deepEqual(changes, ["1"]);
  assert.equal(edits(home).length, 1);
  await api(1, "/archive/restore", "POST", { scope: "all" });
  await flush();
  assert.equal(await event(), "data: changed\n\n");
  assert.deepEqual(changes, ["1", "1"]);
  assert.equal(edits(home).length, 2);
  assert.match(edits(home)[1].text, /Pottery/);
  assert.equal(edits(shop).length, 2);
  assert.match(JSON.stringify(edits(shop)[1]), /Pears/);
  assert.equal(edits(artifact).length, 2);
  assert.doesNotMatch(edits(artifact)[1].text, /Archived/);
  assert.equal(s.sweep().count, 0);
  assert.equal(calls.filter((c) => c.method === "pinChatMessage").length, 1);
});

test("startup migration repeats safely, preserves legacy archives and runs the owner's persisted setting", async (t) => {
  const env = { DATA_DIR: mkdtempSync(join(tmpdir(), "noggin-age-")) };
  t.after(() => rmSync(env.DATA_DIR, { recursive: true }));
  const path = join(env.DATA_DIR, "noggin.sqlite");
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT,status TEXT,settings TEXT);
    INSERT INTO users VALUES ('1','Jo','approved','{"theme":"dark"}'),('2','Sam','approved','{}');
    CREATE TABLE items(id TEXT PRIMARY KEY,user_id TEXT,doc TEXT);`);
  const old = {
    kind: "note",
    title: "Lake",
    body: "Lake",
    created: start - 30 * day,
  };
  for (const id of ["active", "legacy"])
    db.prepare("INSERT INTO items VALUES (?,'1',?)").run(
      id,
      JSON.stringify({ ...old, id, archived: id === "legacy" }),
    );
  db.close();
  let now = start;
  for (let pass = 0; pass < 2; pass++) {
    const service = createService(env, { now: () => now });
    try {
      service.maintain();
      const s = service.scoped("1");
      assert.equal(s.me().settings.theme, "dark");
      assert.equal(s.me().settings.autoArchive, "never");
      assert.equal(s.get("legacy").archivedBy, "manual");
      assert.equal(s.get("legacy").archivedAt, undefined);
      assert.equal(s.restoreArchive({ scope: "auto" }).count, 0);
      assert.equal(s.archive().length, 1);
      assert.equal((await s.items())[0].id, "active");
      if (pass) {
        await s.patch("active", { body: "Lake walk" });
        assert.equal(s.settings({ autoArchive: 3 }).sweep.count, 0);
      }
    } finally {
      service.close();
    }
  }
  now += 4 * day;
  let batchId;
  for (let pass = 0; pass < 2; pass++) {
    const service = createService(env, { now: () => now });
    try {
      service.maintain();
      const s = service.scoped(1);
      assert.equal(s.me().settings.autoArchive, 3);
      assert.equal(service.user(2).settings.autoArchive, "never");
      assert.equal(s.archive().length, 2);
      if (!pass) batchId = s.get("active").archiveBatch;
      else {
        assert.equal(s.get("active").archiveBatch, batchId);
        assert.equal(s.restoreArchive({ scope: "batch", batchId }).count, 1);
        assert.equal(s.sweep().count, 0);
        assert.equal(s.archive()[0].id, "legacy");
      }
    } finally {
      service.close();
    }
  }
});

test("Telegram pin events protect live artifacts until unpinned and archive changes never send extra cards", async (t) => {
  const app = await fixture(t);
  const { s, advance } = app;
  const offline = (await s.createArtifact({ type: "card", title: "Offline" }))
    .item;
  const { bot, calls, tap } = telegram(app);
  const { item } = await s.createArtifact({ type: "card", title: "Live" });
  await settle();
  const mid = s.bot("artifact:" + item.id).mid;
  await bot.handle({
    message: {
      chat: { id: 1, type: "private" },
      from: { id: 1 },
      pinned_message: { message_id: mid },
    },
  });
  await settle();
  assert.ok(s.get(item.id).pinned);
  advance(5 * day);
  assert.equal(s.settings({ autoArchive: 1 }).sweep.count, 1);
  assert.ok(s.get(offline.id).archived);
  const card = () =>
    calls.findLast((c) => c.message_id === mid && c.reply_markup);
  await tap(action(card(), /Unpin/), mid);
  assert.equal(s.sweep().count, 0);
  advance(2 * day);
  assert.equal(s.sweep().count, 1);
  await settle();
  await tap(action(card(), /Restore/), mid);
  assert.deepEqual(s.get(item.id).artifact, item.artifact);
  assert.equal(s.sweep().count, 0);
  s.restoreArchive({ scope: "all" });
  await settle();
  assert.equal(calls.filter((c) => c.method === "sendMessage").length, 1);
});
