import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { setup } from "./api-fixture.js";
import { createBot } from "../server/bot.js";
import { classify } from "../server/parse.js";

const transcript =
  "Hey, can you make a note? I need to do three things today. I need to chop wood, collect water, and bury stone.";
const titles = ["Chop wood", "Collect water", "Bury stone"];
const voice = { AI_API_KEY: "fixture", AI_TRANSCRIBE_MODEL: "test" };
const wav = Buffer.alloc(400);
wav.write("RIFF");
wav.write("WAVEfmt ", 8);

function model(t, output, text = transcript) {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, { body }) => {
    if (body instanceof FormData) {
      requests.push(body.get("model"));
      return Response.json({ text });
    }
    requests.push(JSON.parse(body));
    if (!output) throw Error("Offline");
    return Response.json({
      usage: { total_tokens: 600 },
      choices: [{ message: { content: JSON.stringify(output) } }],
    });
  });
  return requests;
}

async function chat(t, config) {
  const { service, env } = await setup(t, config);
  const calls = [];
  const bot = createBot(service, env, async (method, args) => {
    const call = { method, message_id: calls.length + 1, ...args };
    calls.push(call);
    return method === "download" ? wav : call;
  });
  async function send(fields, data, id = 1) {
    const message = {
      from: { id },
      chat: { type: "private", id },
      message_id: 99,
      ...fields,
    };
    await bot.handle(
      data
        ? { callback_query: { from: message.from, message, data } }
        : { message },
    );
    return calls.at(-1);
  }
  return { service, env, send, calls, s: service.scoped(1) };
}

test("one Telegram voice capture adds three tasks, refreshes Home once and undoes the whole recording", async (t) => {
  const { service, env, send, calls, s } = await chat(t, voice);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const requests = model(t, { kind: "task", tasks: titles });
  await send({ text: "/home" });
  const home = s.bot("home").mid;
  calls.length = 0;
  const changes = [];
  service.events.on("change", (id) => changes.push(id));
  const saved = await send({
    voice: { file_id: "test", file_size: wav.length },
  });
  assert.deepEqual(
    calls.map((c) => c.method),
    ["download", "sendMessage"],
  );
  assert.equal(
    saved.text,
    "✅ Added 3 tasks\n• Chop wood\n• Collect water\n• Bury stone",
  );
  assert.deepEqual(changes, ["1"]);
  const items = s.list("todo");
  assert.deepEqual(
    items.map((x) => x.title),
    titles,
  );
  assert.deepEqual(
    items.map((x) => x.body),
    titles,
  );
  assert.deepEqual(
    items.map((x) => x.state),
    ["now", "next", "next"],
  );
  assert.deepEqual(readdirSync(env.DATA_DIR + "/uploads"), [items[0].file.id]);
  const other = service.scoped(2);
  for (const x of items) {
    assert.ok(x.file.audio);
    assert.deepEqual(s.attachment(x.id).buffer, wav);
    assert.throws(() => other.attachment(x.id), { status: 404 });
  }
  assert.deepEqual(await other.items(), []);
  assert.equal(requests.length, 2);
  const [speech, classification] = requests;
  assert.equal(speech, "test");
  assert.equal(classification.messages[1].content, transcript);
  assert.match(classification.messages[0].content, /"tasks"/);
  assert.equal(classification.response_format.type, "json_object");
  assert.equal(classification.max_completion_tokens, 1200);
  const db = new DatabaseSync(env.DATA_DIR + "/noggin.sqlite", {
    readOnly: true,
  });
  t.after(() => db.close());
  const usage = db.prepare("SELECT tokens,cost FROM usage").get();
  assert.equal(usage.tokens, 600);
  assert.ok(Math.abs(usage.cost - 0.0066) < 1e-9);
  t.mock.timers.tick(1300);
  await new Promise((resolve) => setImmediate(resolve));
  const edits = calls.filter((c) => c.method === "editMessageText");
  assert.equal(edits.length, 1);
  assert.equal(edits[0].message_id, home);
  assert.match(edits[0].text, /Tasks · 3/);
  const buttons = saved.reply_markup.inline_keyboard
    .flat()
    .map((b) => b.callback_data);
  const undos = buttons.filter((b) => b.startsWith("undo:"));
  assert.equal(undos.length, 1);
  const inspect = "inspect:" + items[1].id;
  assert.ok(buttons.includes(inspect));
  assert.match((await send({}, inspect)).text, /Collect water/);
  assert.match((await send({}, undos[0], 2)).text, /Couldn’t find/);
  assert.equal(s.list("todo").length, 3);
  assert.match(
    (await send({ message_id: saved.message_id }, undos[0])).text,
    /Undone/,
  );
  assert.deepEqual(await s.items(), []);
  assert.deepEqual(readdirSync(env.DATA_DIR + "/uploads"), []);
  assert.deepEqual(changes, ["1", "1"]);
});

for (const [scenario, cap, expected] of [
  ["classification fails", "5", 3],
  ["transcription exhausts the budget", "0.006", 1],
])
  test("voice transcript splits locally when " + scenario, async (t) => {
    const { send, s, service } = await chat(t, {
      ...voice,
      AI_MONTHLY_BUDGET_USD: cap,
    });
    t.mock.method(console, "warn", () => {});
    const requests = model(t);
    const result = await send({
      audio: { file_id: "test", file_size: wav.length },
    });
    assert.match(result.text, /Added 3 tasks/);
    const items = s.list("todo");
    assert.deepEqual(
      items.map((x) => x.title),
      titles,
    );
    assert.equal(requests.length, expected);
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    s.remove(items[0].id);
    t.mock.timers.tick(600001);
    service.cleanup();
    assert.deepEqual(s.attachment(items[2].id).buffer, wav);
  });

test("typed task lists use one API transaction with owner-scoped revision checks and the selected destination", async (t) => {
  const { api } = await setup(t);
  const parent = (
    await api(1, "/categories", "POST", { kind: "task", name: "Outdoors" }, 201)
  ).category;
  const child = (
    await api(
      1,
      "/categories",
      "POST",
      { parentId: parent.id, name: "Camp" },
      201,
    )
  ).category;
  const elsewhere = await api(2, "/items", "POST", { body: "Call Sam" }, 201);
  const { item, items, undo } = await api(
    1,
    "/items",
    "POST",
    { body: transcript, subcategoryId: child.id },
    201,
  );
  assert.deepEqual(item, items[0]);
  assert.deepEqual(
    items.map((x) => x.title),
    titles,
  );
  assert.ok(
    items.every(
      (x) =>
        x.categoryId === parent.id &&
        x.subcategoryId === child.id &&
        x.revision,
    ),
  );
  assert.deepEqual(await api(1, "/lists/todo"), items);
  assert.deepEqual(await api(1, "/items?q=stone"), [items[2]]);
  await api(2, "/undo/" + undo, "POST", {}, 404);
  await api(
    2,
    "/items",
    "POST",
    { body: transcript, categoryId: parent.id },
    404,
  );
  const edit = await api(1, "/items/" + items[2].id, "PATCH", {
    body: "Bury stone by the gate",
  });
  await api(1, "/undo/" + undo, "POST", {}, 409);
  assert.deepEqual(await api(1, "/lists/todo"), [item, items[1], edit.item]);
  await api(1, "/undo/" + edit.undo, "POST", {});
  await api(1, "/undo/" + undo, "POST", {});
  assert.deepEqual(await api(1, "/items?q=stone"), []);
  assert.deepEqual(await api(1, "/items"), []);
  assert.deepEqual(await api(2, "/items"), [elsewhere.item]);
});

test("local splitting recognizes spoken framing, bullets, numbers and distinct actions", () => {
  for (const body of [
    transcript,
    "I need to do three things today: chop wood, collect water and bury stone",
    "todo: chop wood, collect water, bury stone",
    "Hey can you make a note, I need to chop wood, collect water and bury stone",
    "Things to do: chop wood and collect water and bury stone.",
    "Remind me to chop wood and collect water and bury stone.",
    "1. chop wood\n2. collect water\n3. bury stone",
    "1) chop wood 2) collect water 3) bury stone",
    "- chop wood\n- collect water\n- bury stone",
    "• chop wood • collect water • bury stone",
    "chop wood\ncollect water\nbury stone",
    "todo: chop wood, collect water, Chop wood, bury stone",
  ])
    assert.deepEqual(classify(body).tasks, titles, body);
  assert.deepEqual(
    classify("Today: remind me to call Sam at 5, pay rent and text Jo").tasks,
    ["Call Sam at 5", "Pay rent", "Text Jo"],
  );
  assert.deepEqual(classify("todo: buy milk and eggs, call Sam at 5").tasks, [
    "Buy milk and eggs",
    "Call Sam at 5",
  ]);
  assert.deepEqual(classify("1. call Sam at 5. 2. pay rent").tasks, [
    "Call Sam at 5",
    "Pay rent",
  ]);
});

test("a typed Telegram list adds tasks and an edit keeps the existing item", async (t) => {
  const { send, s } = await chat(t);
  const body = "To-do list: chop wood, collect water, bury stone";
  assert.match((await send({ text: body })).text, /Added 3 tasks/);
  const [first] = s.list("todo");
  const { item, items } = await s.patch(first.id, { body });
  assert.equal(items, undefined);
  assert.equal(item.tasks, undefined);
  assert.equal(item.body, body);
  assert.equal(s.list("todo").length, 3);
});

test("multipart capture splits a typed caption without turning the missing transcript into a task", async (t) => {
  const { api } = await setup(t);
  const data = new FormData();
  data.set("body", "todo: chop wood, collect water, bury stone");
  data.set("file", new Blob([wav]), "voice.wav");
  const { item, items } = await api(1, "/items", "POST", data, 201);
  assert.deepEqual(item, items[0]);
  assert.deepEqual(
    items.map((x) => x.title),
    titles,
  );
  for (const task of items)
    assert.deepEqual(await api(1, "/items/" + task.id + "/attachment"), wav);
});

test("single tasks and other capture kinds keep their contents", async (t) => {
  const { service } = await setup(t);
  const s = service.scoped(1);
  for (const [body, kind] of [
    ["call Sam and ask about the trip", "task"],
    ["I need to buy milk and eggs for the cake", "task"],
    ["buy milk and eggs for the cake", "shopping"],
    ["milk, eggs and bread", "shopping"],
    [
      "Soup\nIngredients:\n2 carrots\n1 onion\nSteps:\n1. Chop carrots\n2. Collect water",
      "recipe",
    ],
    ["Meeting notes:\nChop wood\nCollect water", "note"],
    ["Mum said to chop wood, collect water and bury stone", "heard"],
  ]) {
    const result = await s.capture({ body });
    assert.equal(result.items, undefined);
    assert.equal(result.item.kind, kind, body);
    assert.equal(result.item.body, body);
    if (body === "milk, eggs and bread")
      assert.deepEqual(
        result.item.entries.map((e) => e.text),
        ["milk", "eggs", "bread"],
      );
  }
  for (const kind of [
    "note",
    "shopping",
    "heard",
    "recipe",
    "link",
    "ai_snippet",
  ]) {
    const result = await s.capture({ body: transcript, kind });
    assert.equal(result.item.kind, kind);
    assert.equal(result.items, undefined);
  }
});

test("classification can supply titles beyond local parsing and keeps the selected task folder", async (t) => {
  const { service } = await setup(t, voice);
  const s = service.scoped(1);
  const categoryId = s.createCategory({ kind: "task", name: "Travel" }).category
    .id;
  const requests = model(t, {
    kind: "task",
    tasks: ["remind me to call Sam at 5.", "pack the tent"],
    categoryId,
    confidence: 0.91,
  });
  const { items } = await s.capture({
    body: "Two jobs for the trip. Sam needs a call at 5. The tent needs packing.",
  });
  assert.deepEqual(
    items.map((x) => x.title),
    ["Call Sam at 5", "Pack the tent"],
  );
  assert.ok(items.every((x) => x.categoryId === categoryId));
  assert.equal(requests.length, 1);
});

test("invalid model lists retry and fall back without storing partial tasks", async (t) => {
  const { service } = await setup(t, voice);
  const s = service.scoped(1);
  t.mock.method(console, "warn", () => {});
  const output = { kind: "task" };
  const requests = model(t, output);
  for (const tasks of [
    ["One"],
    ["One", " "],
    ["One", "one."],
    ["One", "x".repeat(121)],
    ["One", "<b>Two</b>"],
    ["One", "two\nthree"],
    ["One", "password: fixture"],
    ["One", { title: "Two" }],
    Array.from({ length: 21 }, (_, i) => "Job " + i),
  ]) {
    output.tasks = tasks;
    requests.length = 0;
    const { items, undo } = await s.capture({ body: transcript });
    assert.deepEqual(
      items.map((x) => x.title),
      titles,
    );
    assert.equal(requests.length, 2);
    s.undo(undo);
  }
  assert.deepEqual(await s.items(), []);
});

test("credential checks see the full capture before any split or file write", async (t) => {
  const { service, env } = await setup(t, voice);
  const s = service.scoped(1);
  const body = transcript + " password: fixture";
  const requests = model(t, { kind: "task", tasks: titles }, body);
  await assert.rejects(s.capture({ body }), { status: 422 });
  assert.deepEqual(requests, []);
  await assert.rejects(s.capture({}, wav), { status: 422 });
  assert.deepEqual(requests, ["test"]);
  assert.deepEqual(await s.items(), []);
  assert.deepEqual(readdirSync(env.DATA_DIR + "/uploads"), []);
});

test("Telegram only says Updated on a change, including Later on the original card", async (t) => {
  const { send, s } = await chat(t);
  const saved = await send({ text: "Call Sam" });
  assert.match(saved.text, /Tasks · Saved/);
  const [item] = s.list("todo");
  for (const action of [
    "inspect:" + item.id,
    "minutes:" + item.id + ":" + item.minutes,
    "kind:" + item.id + ":task",
    "next:" + item.id,
  ]) {
    assert.doesNotMatch((await send({}, action)).text, /Updated/);
  }
  const reply = await send({
    text: item.body,
    reply_to_message: { message_id: saved.message_id },
  });
  assert.doesNotMatch(reply.text, /Updated/);
  assert.equal(s.get(item.id).revision, item.revision);
  const later = await send(
    { message_id: saved.message_id },
    "later:" + item.id,
  );
  assert.equal(later.method, "editMessageText");
  assert.match(later.text, /Tasks · Updated/);
  const changed = s.get(item.id);
  assert.equal(changed.state, "later");
  assert.doesNotMatch((await send({}, "later:" + item.id)).text, /Updated/);
  assert.equal(s.get(item.id).revision, changed.revision);
});
