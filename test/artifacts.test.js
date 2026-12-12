import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { setup } from "./api-fixture.js";
import { artifactIntent, artifactSchema } from "../server/artifacts.js";
import { artifactCard } from "../server/artifact-bot.js";
import { createBot } from "../server/bot.js";
import { artifactTypes, remaining } from "../shared/artifacts.js";

const boxes = { text: "Boxes", done: false };
const examples = {
  checklist: { sections: [{ title: "Today", items: [boxes] }] },
  tracker: {
    counters: [{ label: "Water", count: 0, target: 8, unit: "cups" }],
  },
  table: {
    columns: ["Name", "Price"],
    rows: [
      ["Breeze", "$8"],
      ["Wind", "$6"],
    ],
  },
  routine: { steps: [{ text: "Stretch", seconds: 60 }, { text: "Tea" }] },
  packing: { sections: [{ items: [{ ...boxes, qty: 2 }] }] },
  card: { fields: [{ label: "Name", value: "Jo" }] },
  poll: { options: ["Pizza", "Tacos"] },
};
const invalid = {
  checklist: { sections: [{ items: [{ ...boxes, id: "untrusted" }] }] },
  tracker: { counters: [{ label: "Water", count: "0" }] },
  table: { rows: [["Breeze"]] },
  routine: { steps: [{ text: "Tea", seconds: -1 }] },
  packing: { sections: [{ items: [{ ...boxes, qty: 0 }] }] },
  card: { fields: [{ label: "Name", value: "x".repeat(501) }] },
  poll: { options: ["Pizza"] },
};
const widget = (type, title = "Moving house") => ({
  type,
  title,
  ...examples[type],
});
for (const type of Object.keys(artifactTypes))
  test(type + " validates only bounded data with the expected fields", () => {
    const data = widget(type);
    assert.deepEqual(artifactSchema.parse(data), data);
    const key = Object.keys(examples[type])[0];
    for (const input of [
      { ...data, ...invalid[type] },
      { ...data, type: "html" },
      { ...data, id: "from model" },
      { ...data, title: false },
      { ...data, title: "x".repeat(101) },
      { ...data, title: "\0\n" },
      { ...data, [key]: Array(61).fill(data[key][0]) },
      { type, title: "Missing data" },
    ])
      assert.equal(artifactSchema.safeParse(input).success, false);
  });

test("the item cap is shared across sections, controls are stripped and credentials refused", async (t) => {
  const { api } = await setup(t);
  const section = { items: Array(31).fill(boxes) };
  await api(
    1,
    "/artifacts",
    "POST",
    { artifact: { ...widget("checklist"), sections: [section, section] } },
    400,
  );
  await api(
    1,
    "/artifacts",
    "POST",
    {
      artifact: {
        ...widget("card"),
        fields: [{ label: "password", value: "example" }],
      },
    },
    422,
  );
  const { item } = await api(
    1,
    "/artifacts",
    "POST",
    { type: "packing", title: "B\u0000ag", items: "Hat\u0085, Sh\u202eoes" },
    201,
  );
  assert.equal(item.title, "Bag");
  assert.deepEqual(
    item.artifact.sections[0].items.map((i) => i.text),
    ["Hat", "Shoes"],
  );
  await api(
    1,
    "/items/" + item.id + "/actions",
    "POST",
    { op: "add_item", text: "password: example" },
    422,
  );
  assert.deepEqual(await api(1, "/items"), [item]);
});

test("artifact text is literal in storage, escaped exactly in Telegram and text-only in React", async (t) => {
  const { service } = await setup(t);
  const title = '<script>alert(1)</script> &amp; "hi"';
  const items = [
    '<b onclick="alert(1)">',
    `"</a><a href='javascript:alert(1)'>"`,
    "&lt;b&gt;",
  ];
  const artifact = {
    type: "checklist",
    title,
    sections: [{ items: items.map((text) => ({ text, done: false })) }],
  };
  const s = service.scoped(1);
  const { item } = await s.createArtifact({ artifact });
  assert.deepEqual(s.get(item.id).artifact, artifact);
  const [html, rows, mode] = artifactCard(item);
  assert.deepEqual(mode, { parse_mode: "HTML" });
  assert.equal(
    html,
    [
      "🧩 Checklist",
      "<b>&lt;script&gt;alert(1)&lt;/script&gt; &amp;amp; &quot;hi&quot;</b>",
      "0 of 3 ticked",
      "",
      "◯ &lt;b onclick=&quot;alert(1)&quot;&gt;",
      "◯ &quot;&lt;/a&gt;&lt;a href='javascript:alert(1)'&gt;&quot;",
      "◯ &amp;lt;b&amp;gt;",
    ].join("\n"),
  );
  assert.ok(rows.flat().every((b) => b.callback_data && !b.url && !b.web_app));
  for (const file of readdirSync("client").filter((name) =>
    /\.jsx?$/.test(name),
  ))
    assert.doesNotMatch(
      readFileSync("client/" + file, "utf8"),
      /dangerouslySetInnerHTML|\.innerHTML\s*=/,
    );
});

test("even the widest escaped widgets page safely with short callbacks", () => {
  const quote = (n) => '"'.repeat(n);
  for (const data of [
    {
      type: "checklist",
      sections: [{ items: Array(60).fill({ ...boxes, text: quote(160) }) }],
    },
    { type: "poll", options: Array(12).fill(quote(160)) },
    {
      type: "table",
      columns: Array(12).fill(quote(60)),
      rows: Array(16).fill(Array(12).fill(quote(100))),
    },
    {
      type: "card",
      fields: Array(12).fill({ label: quote(60), value: quote(500) }),
    },
  ]) {
    const title = quote(100);
    const item = {
      artifact: artifactSchema.parse({ ...data, title }),
      title,
      progress: { pick: 0 },
      id: "i".repeat(12),
      revision: "v".repeat(12),
    };
    let page = 0;
    for (;;) {
      const [html, rows] = artifactCard(item, {
        page,
        token: "u".repeat(12),
        expires: Date.now() + 60000,
        fallback: true,
      });
      assert.ok(html.length <= 4096);
      assert.ok(rows.length <= 11);
      assert.ok(
        rows.flat().every((b) => Buffer.byteLength(b.callback_data) <= 64),
      );
      if (!rows.flat().some((b) => b.text === "→")) break;
      assert.ok(++page < 200);
    }
    assert.ok(page > 0);
  }
});

const buttons = (card) => card.reply_markup.inline_keyboard.flat();
async function harness(t, extra = {}) {
  const fixture = await setup(t, {
    PUBLIC_BASE_URL: "https://example.org",
    ...extra,
  });
  const { service, env } = fixture;
  const s = service.scoped(1);
  const calls = [];
  let missing, download;
  const bot = createBot(service, env, async (method, args) => {
    const record = { method, ...args };
    calls.push(record);
    if (method === "download") return download;
    if (method === "sendMessage") record.message_id = 100 + calls.length;
    if (method === "editMessageText" && args.message_id === missing)
      throw Error("Bad Request: message to edit not found");
    return { message_id: record.message_id };
  });
  async function send(text, reply, user = 1) {
    await bot.handle({
      message: {
        from: { id: user },
        chat: { type: "private", id: user },
        message_id: 5,
        text,
        reply_to_message: reply && { message_id: reply },
      },
    });
    return calls.at(-1);
  }
  async function media(type, bytes, caption) {
    download = bytes;
    const file = { file_id: "fixture", file_size: bytes.length };
    await bot.handle({
      message: {
        from: { id: 1 },
        chat: { type: "private", id: 1 },
        message_id: 6,
        caption,
        [type]: type === "photo" ? [file] : file,
      },
    });
  }
  async function tap(mid, data, user = 1, chat = user) {
    const id = "tap" + calls.length;
    await bot.handle({
      callback_query: {
        id,
        data,
        from: { id: user },
        message: { message_id: mid, chat: { id: chat, type: "private" } },
      },
    });
    assert.equal(
      calls.filter(
        (c) => c.callback_query_id === id && c.method === "answerCallbackQuery",
      ).length,
      1,
    );
    return calls.at(-1);
  }
  const live = (key) => s.bot("artifact:" + key);
  const card = (key) =>
    calls.findLast((c) => c.message_id === live(key).mid && c.reply_markup);
  const action = (key, op, index) => {
    const b = buttons(card(key)).find((b) => {
      const parts = b.callback_data?.split(":");
      return (
        parts?.[3] === op && (index === undefined || parts[4] === String(index))
      );
    });
    assert.ok(b, "missing " + op);
    return b.callback_data;
  };
  const press = (key, op, index) => tap(live(key).mid, action(key, op, index));
  async function create(type) {
    const { item } = await s.createArtifact({ artifact: widget(type) });
    await new Promise((resolve) => setImmediate(resolve));
    return item.id;
  }
  return {
    ...fixture,
    s,
    calls,
    bot,
    send,
    media,
    tap,
    live,
    card,
    press,
    action,
    create,
    lose: (mid) => (missing = mid),
  };
}

const voiceEnv = { AI_API_KEY: "fixture", AI_TRANSCRIBE_MODEL: "test" };
const spokenRequest = "make me a checklist for moving house and pin it";
const wav = Buffer.alloc(400);
wav.write("RIFF");
wav.write("WAVEfmt ", 8);

function mockVoice(t, transcript, output = widget("checklist")) {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, { body }) => {
    if (body instanceof FormData) {
      requests.push(body.get("model"));
      if (transcript === null) throw Error("transcription unavailable");
      return Response.json({ text: transcript });
    }
    requests.push(JSON.parse(body).messages[1].content);
    return Response.json({
      usage: { total_tokens: 600 },
      choices: [{ message: { content: JSON.stringify(output) } }],
    });
  });
  return requests;
}

test("a spoken checklist request creates one private live artifact and pins it alongside Home", async (t) => {
  const { send, media, calls, s, service, card, env } = await harness(
    t,
    voiceEnv,
  );
  const requests = mockVoice(t, spokenRequest);
  await send("/home");
  const home = s.bot("home").mid;
  await media("voice", wav, "Weekend");
  const items = await s.items();
  assert.equal(items.length, 1);
  const [item] = items;
  assert.deepEqual(item.artifact, widget("checklist"));
  assert.equal(item.pinned, true);
  assert.deepEqual(requests, ["test", spokenRequest]);
  assert.deepEqual(readdirSync(env.DATA_DIR + "/uploads"), []);
  const live = card(item.id);
  assert.equal(live.method, "sendMessage");
  assert.match(live.text, /Boxes/);
  assert.equal(String(live.chat_id), "1");
  assert.notEqual(home, live.message_id);
  assert.deepEqual(
    calls
      .filter(
        (c) => c.method === "sendMessage" || c.method === "pinChatMessage",
      )
      .map((c) => [c.method, c.message_id]),
    [
      ["sendMessage", home],
      ["pinChatMessage", home],
      ["sendMessage", live.message_id],
      ["pinChatMessage", live.message_id],
    ],
  );
  assert.ok(
    !calls.some((c) =>
      ["unpinChatMessage", "deleteMessage"].includes(c.method),
    ),
  );
  const other = service.scoped(2);
  assert.deepEqual(await other.items(), []);
  assert.throws(() => other.get(item.id), { status: 404 });
  const db = new DatabaseSync(env.DATA_DIR + "/noggin.sqlite", {
    readOnly: true,
  });
  t.after(() => db.close());
  const usage = db.prepare("SELECT tokens,cost FROM usage").get();
  assert.equal(usage.tokens, 600);
  assert.ok(Math.abs(usage.cost - 0.0066) < 1e-9);
});

test("an audio file uses the local checklist when transcription exhausts the budget", async (t) => {
  const { media, s, card } = await harness(t, {
    ...voiceEnv,
    AI_MONTHLY_BUDGET_USD: "0.006",
  });
  const requests = mockVoice(t, spokenRequest);
  await media("audio", wav);
  const [item] = await s.items();
  assert.equal(item.artifact.type, "checklist");
  assert.match(card(item.id).text, /simple checklist locally/);
  assert.deepEqual(requests, ["test"]);
});

for (const [scenario, transcript] of [
  ["ordinary transcript", "The keys are on the shelf"],
  ["failed transcription", null],
  ["no transcription configured", undefined],
])
  test("voice capture retains audio with " + scenario, async (t) => {
    const { media, s, calls } = await harness(
      t,
      transcript === undefined ? {} : voiceEnv,
    );
    const requests = mockVoice(t, transcript, { kind: "note" });
    await media("voice", wav, spokenRequest);
    const items = await s.items();
    assert.equal(items.length, 1);
    const [item] = items;
    assert.notEqual(item.kind, "artifact");
    assert.equal(
      item.body,
      spokenRequest + "\n" + (transcript || "Voice note, not transcribed yet"),
    );
    assert.deepEqual(s.attachment(item.id).buffer, wav);
    assert.ok(!calls.some((c) => c.method === "pinChatMessage"));
    assert.deepEqual(
      requests,
      transcript === undefined ? [] : ["test", item.body],
    );
  });

test("a photo caption cannot create an artifact", async (t) => {
  const { media, s } = await harness(t);
  await media("photo", Buffer.from("GIF89a" + "0".repeat(32)), spokenRequest);
  const [item] = await s.items();
  assert.equal(item.body, spokenRequest);
  assert.equal(item.file.audio, false);
  assert.notEqual(item.kind, "artifact");
});

test("/make and /artifact work without AI, including prompts, edits by reply and by title", async (t) => {
  const { send, s, tap, live, press } = await harness(t);
  const chooser = await send("/artifact");
  assert.equal(buttons(chooser).length, 7);
  const prompt = await tap(chooser.message_id, "make:tracker");
  await send("Habits: Water 8 cups", prompt.message_id);
  assert.deepEqual((await s.items())[0].artifact, widget("tracker", "Habits"));
  await send("/make Moving house: boxes, plants, change address");
  const [item] = await s.items();
  const mid = live(item.id).mid;
  const list = () => s.get(item.id).artifact.sections;
  assert.equal(item.artifact.type, "checklist");
  assert.equal(list()[0].items.length, 3);
  await send("add 'book van' to the moving list");
  assert.equal(list()[0].items[3].text, "book van");
  await send("tick boxes", mid);
  assert.ok(list()[0].items[0].done);
  await send("remove the plants item", mid);
  assert.deepEqual(
    list()[0].items.map((x) => x.text),
    ["boxes", "change address", "book van"],
  );
  await send("add a section Kitchen", mid);
  await send("add 'tea'", mid);
  assert.equal(list()[1].title, "Kitchen");
  assert.equal(list()[1].items[0].text, "tea");
  const help = await press(item.id, "edit");
  await send("rename it to Big Move", help.message_id);
  assert.equal(s.get(item.id).title, "Big Move");
  await press(item.id, "undo");
  assert.equal(s.get(item.id).title, "Moving house");
  assert.equal(live(item.id).mid, mid);
  await send("add milk to my shopping list");
  assert.equal(s.list("shopping")[0].text, "milk");
});

test("natural requests use JSON mode and validated edit operations, then share the monthly cap", async (t) => {
  const { service, s, send, live, env } = await harness(t, {
    AI_API_KEY: "fixture",
    AI_MONTHLY_BUDGET_USD: "0.001",
  });
  for (const input of [
    "make me an interactive todo list for moving house and pin it",
    "make a habit tracker for water, stretching and reading",
    "compare these three vacuums: A, B, C",
    "a morning routine with timers",
    "packing list for a beach weekend",
    "a poll: pizza or tacos?",
    "build me a counter",
  ])
    assert.ok(artifactIntent(input), input);
  assert.ok(!artifactIntent("Make dinner"));
  const requests = [];
  let alerts = 0;
  service.events.on("budget", () => alerts++);
  const outputs = [
    widget("checklist"),
    {
      operations: [
        { op: "rename", title: "New flat" },
        { op: "add_item", text: "Van" },
      ],
    },
  ];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push(JSON.parse(options.body));
    return Response.json({
      usage: { total_tokens: 600 },
      choices: [{ message: { content: JSON.stringify(outputs.shift()) } }],
    });
  });
  await send("make me an interactive todo list for moving house and pin it");
  const [item] = await s.items();
  assert.deepEqual(item.artifact, widget("checklist"));
  assert.equal(item.pinned, true);
  await send("Call this New flat and include Van", live(item.id).mid);
  assert.equal(s.get(item.id).title, "New flat");
  assert.equal(s.get(item.id).artifact.sections[0].items[1].text, "Van");
  const response = await send(
    "create a tracker for water, stretching and reading",
  );
  assert.match(response.text, /simple checklist locally/);
  assert.equal((await s.items())[0].artifact.sections[0].items.length, 3);
  assert.equal(requests.length, 2);
  assert.match(requests[0].messages[0].content, /checklist/);
  assert.match(requests[1].messages[0].content, /add_item/);
  for (const request of requests) {
    assert.equal(request.response_format.type, "json_object");
    assert.ok(request.max_completion_tokens > 0);
  }
  const db = new DatabaseSync(env.DATA_DIR + "/noggin.sqlite", {
    readOnly: true,
  });
  t.after(() => db.close());
  const row = db.prepare("SELECT tokens,cost FROM usage").get();
  assert.equal(row.tokens, 1200);
  assert.ok(Math.abs(row.cost - 0.0012) < 1e-9);
  assert.equal(alerts, 1);
});

test("invalid generation and raw rewrites retry once and fall back without storing model data", async (t) => {
  const { service } = await setup(t, { AI_API_KEY: "fixture" });
  const s = service.scoped(1);
  const warn = t.mock.method(console, "warn", () => {});
  const bad = { ...widget("poll"), id: "model-id" };
  const mock = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify(bad) } }] }),
  );
  const { item, fallback } = await s.capture({
    body: "create a checklist: tea, milk",
  });
  assert.equal(fallback, true);
  assert.equal(mock.mock.callCount(), 2);
  assert.equal(item.artifact.type, "checklist");
  assert.deepEqual(
    item.artifact.sections[0].items.map((i) => i.text),
    ["tea", "milk"],
  );
  await s.mutateArtifact(item.id, { instruction: "add sugar" });
  assert.equal(mock.mock.callCount(), 4);
  assert.equal(warn.mock.callCount(), 4);
  assert.equal(s.get(item.id).artifact.sections[0].items.at(-1).text, "sugar");
  assert.doesNotMatch(JSON.stringify(await s.items()), /model-id|Pizza/);
});

test("Telegram changes each widget in place and rejects stale buttons", async (t) => {
  const { s, create, press, action, tap, live, card, send, calls } =
    await harness(t);
  const checklist = await create("checklist");
  const stale = action(checklist, "tick");
  await press(checklist, "tick");
  assert.equal(s.get(checklist).artifact.sections[0].items[0].done, true);
  assert.match(
    (await tap(live(checklist).mid, stale)).text,
    /version has changed/,
  );
  assert.match(card(checklist).text, /☑ Boxes/);
  const packing = await create("packing");
  await press(packing, "tick");
  assert.match(card(packing).text, /☑ Boxes × 2/);
  const tracker = await create("tracker");
  for (const [op, count] of [
    ["increment", 1],
    ["decrement", 0],
    ["increment", 1],
    ["reset", 0],
  ]) {
    await press(tracker, op);
    assert.equal(s.get(tracker).artifact.counters[0].count, count);
  }
  const table = await create("table");
  await press(table, "star", 1);
  assert.equal(s.get(table).progress.pick, 1);
  assert.match(card(table).text, /★ Name: Wind/);
  await press(table, "star", 1);
  assert.equal(s.get(table).progress.pick, null);
  const poll = await create("poll");
  await press(poll, "vote", 0);
  await press(poll, "pick");
  const { vote, pick } = s.get(poll).progress;
  assert.equal(vote, 0);
  assert.ok([0, 1].includes(pick));
  assert.ok(card(poll).text.includes("🎲 " + examples.poll.options[pick]));
  const note = await create("card");
  const question = await press(note, "field");
  await send("Taylor & Sam", question.message_id);
  assert.equal(s.get(note).artifact.fields[0].value, "Taylor & Sam");
  assert.match(card(note).text, /Taylor &amp; Sam/);
  assert.equal(
    calls.filter((c) => c.method === "sendMessage" && c.parse_mode === "HTML")
      .length,
    6,
  );
  for (const id of [checklist, packing, tracker, table, poll, note])
    assert.equal(card(id).method, "editMessageText");
});

test("routine timestamps survive pause, refresh, next, back, finish and reset", async (t) => {
  const { s, create, press, card } = await harness(t);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const id = await create("routine");
  const state = () => s.get(id).progress;
  const initial = state();
  await press(id, "start");
  assert.equal(state().started_at, Date.now());
  t.mock.timers.tick(11200);
  await press(id, "refresh");
  assert.match(card(id).text, /0:49 left/);
  await press(id, "pause");
  t.mock.timers.tick(5000);
  assert.equal(state().started_at, null);
  assert.equal(remaining(examples.routine.steps[0], state()), 49);
  await press(id, "start");
  t.mock.timers.tick(2000);
  await press(id, "refresh");
  assert.match(card(id).text, /0:47 left/);
  await press(id, "next");
  assert.equal(state().current, 1);
  assert.equal(state().elapsed, 0);
  await press(id, "back");
  assert.equal(state().current, 0);
  assert.match(card(id).text, /1:00 left/);
  await press(id, "next");
  await press(id, "next");
  assert.match(card(id).text, /All done/);
  await press(id, "reset");
  assert.deepEqual(state(), initial);
});

test("artifacts pin independently of Home and recover missing messages, deletion and undo", async (t) => {
  const { s, calls, send, live, press, card, lose, tap } = await harness(t);
  await send("/home");
  const home = s.bot("home").mid;
  await send("/make Move: boxes and pin it");
  await send("/make Beach: towels and pin");
  const [beach, move] = await s.items();
  const mid = live(move.id).mid,
    other = live(beach.id).mid;
  const pins = () => calls.filter((c) => c.method === "pinChatMessage");
  const unpins = () =>
    calls
      .filter((c) => c.method === "unpinChatMessage")
      .map((c) => c.message_id);
  assert.deepEqual(
    pins().map((c) => c.message_id),
    [home, mid, other],
  );
  assert.ok(pins().every((c) => c.disable_notification));
  assert.equal(
    buttons(card(move.id)).find((b) => b.web_app).web_app.url,
    "https://example.org/?artifact=" + move.id,
  );
  await press(move.id, "pin");
  assert.deepEqual(unpins(), [mid]);
  assert.ok(!s.get(move.id).pinned && s.get(beach.id).pinned);
  await press(move.id, "pin");
  assert.equal(pins().at(-1).message_id, mid);
  lose(mid);
  await press(move.id, "tick");
  const fresh = live(move.id).mid;
  assert.notEqual(fresh, mid);
  assert.equal(pins().at(-1).message_id, fresh);
  assert.match(card(move.id).text, /☑ boxes/);
  await press(move.id, "delete");
  assert.match(card(move.id).text, /Remove this artifact/);
  assert.ok(s.get(move.id));
  await press(move.id, "remove");
  assert.throws(() => s.get(move.id), { status: 404 });
  assert.equal(unpins().at(-1), fresh);
  await press(move.id, "undo");
  assert.equal(s.get(move.id).pinned, true);
  assert.equal(pins().at(-1).message_id, fresh);
  await send("/home");
  assert.ok(
    calls.some(
      (c) => c.message_id === home && c.text?.includes("🧩 Artifacts · 2"),
    ),
  );
  await tap(home, "inspect:" + move.id);
  assert.notEqual(live(move.id).mid, fresh);
  assert.equal(pins().at(-1).message_id, live(move.id).mid);
  assert.ok(
    calls.some((c) => c.method === "deleteMessage" && c.message_id === fresh),
  );
  assert.equal(s.bot("home").mid, home);
  assert.ok(
    !calls.some(
      (c) =>
        c.method === "unpinAllChatMessages" ||
        (["unpinChatMessage", "deleteMessage"].includes(c.method) &&
          c.message_id === home),
    ),
  );
  assert.ok(unpins().every((id) => id === mid || id === fresh));
});

test(
  "API and Telegram sync in both directions through the user’s SSE stream",
  { timeout: 5000 },
  async (t) => {
    const { api, base, service, live, card, press } = await harness(t);
    const { item } = await api(
      1,
      "/artifacts",
      "POST",
      { type: "checklist", title: "Lunch", items: "Soup, Tea" },
      201,
    );
    const path = "/items/" + item.id;
    const { mid } = live(item.id);
    await api(1, path + "/actions", "POST", {
      op: "add_item",
      text: "Sourdough",
    });
    assert.equal(card(item.id).method, "editMessageText");
    assert.equal(card(item.id).message_id, mid);
    assert.match(card(item.id).text, /Sourdough/);
    const response = await fetch(base + "/api/v1/events", {
      headers: { Authorization: "Bearer " + service.issue(1) },
    });
    const reader = response.body.getReader();
    try {
      assert.match(
        new TextDecoder().decode((await reader.read()).value),
        /: ready/,
      );
      await press(item.id, "tick", 2);
      assert.match(
        new TextDecoder().decode((await reader.read()).value),
        /data: changed/,
      );
    } finally {
      await reader.cancel();
    }
    const changed = await api(1, path);
    assert.ok(changed.artifact.sections[0].items[2].done);
    assert.deepEqual(await api(1, "/items?kind=artifact&q=sourdough"), [
      changed,
    ]);
    const { undo } = await api(1, path, "PATCH", { pinned: true });
    assert.ok(live(item.id).pinned);
    await api(1, "/undo/" + undo, "POST", {});
    assert.ok(!live(item.id).pinned);
  },
);

test("other users cannot list, search, read, edit, pin, delete, undo or tap an artifact", async (t) => {
  const { api, tap, calls, s, live, action, send } = await harness(t);
  const { item, undo } = await api(
    1,
    "/artifacts",
    "POST",
    { artifact: widget("checklist", "Private moving") },
    201,
  );
  const path = "/items/" + item.id;
  assert.deepEqual(await api(2, "/items?kind=artifact"), []);
  assert.deepEqual(await api(2, "/items?q=private"), []);
  await api(2, path, "GET", undefined, 404);
  await api(2, path + "/actions", "POST", { op: "tick", index: 0 }, 404);
  await api(
    2,
    path + "/actions",
    "POST",
    { instruction: "rename to Mine" },
    404,
  );
  await api(2, path, "PATCH", { pinned: true }, 404);
  await api(2, path, "DELETE", undefined, 404);
  await api(2, "/undo/" + undo, "POST", {}, 404);
  const mid = live(item.id).mid;
  for (const op of ["pin", "tick", "delete", "undo", "edit"]) {
    const data = action(item.id, op);
    assert.match((await tap(mid, data, 2)).text, /version has changed/);
    await tap(mid, data, 2, 1);
  }
  await tap(mid, "inspect:" + item.id, 2);
  await send("add 'van' to the moving list", null, 2);
  assert.ok(
    !calls.some(
      (c) =>
        c.method === "pinChatMessage" ||
        (c.chat_id === "2" && c.text?.includes("Private moving")),
    ),
  );
  assert.deepEqual(s.get(item.id), item);
});

test("edits are atomic, validated again after applying, revision checked and undoable", async (t) => {
  const { api } = await setup(t);
  const { item } = await api(
    1,
    "/artifacts",
    "POST",
    { artifact: widget("poll") },
    201,
  );
  const path = "/items/" + item.id;
  const change = path + "/actions";
  for (const bad of [
    { op: "vote", index: 55 },
    { op: "tick", index: 0 },
    { op: "rename", title: "Unsafe", pinned: true },
    { op: "add_item", text: "Soup", seconds: 60 },
    {
      operations: [
        { op: "rename", title: "New" },
        { op: "remove_item", index: 0 },
      ],
    },
    { operations: [{ op: "set_field", index: 0, value: "No" }] },
  ])
    await api(1, change, "POST", bad, 400);
  await api(1, path, "PATCH", { kind: "note" }, 400);
  await api(1, path, "PATCH", { body: "Other" }, 400);
  await api(1, "/items", "POST", { kind: "artifact", body: "Other" }, 400);
  assert.deepEqual(await api(1, path), item);
  const { undo } = await api(
    1,
    change,
    "POST",
    {
      operations: [
        { op: "rename", title: "Dinner" },
        { op: "add_item", text: "Soup" },
      ],
    },
    200,
    { "If-Match": item.revision },
  );
  await api(1, change, "POST", { op: "vote", index: 0 }, 409, {
    "If-Match": item.revision,
  });
  assert.equal((await api(1, path)).artifact.options.length, 3);
  await api(1, "/undo/" + undo, "POST", {});
  assert.deepEqual(await api(1, path), item);
});

test("Telegram moves an artifact without replacing its live controls", async (t) => {
  const { s, send, tap, live, card, create, press } = await harness(t);
  const { category } = s.createCategory({ kind: "artifact", name: "Travel" });
  const key = await create("checklist");
  const { mid } = live(key);
  const move = buttons(card(key)).find((b) => b.text.includes("Move"));
  const picker = await tap(mid, move.callback_data);
  assert.equal(picker.method, "sendMessage");
  const travel = buttons(picker).find((b) => b.text.includes("Travel"));
  await tap(picker.message_id, travel.callback_data);
  assert.equal(s.get(key).categoryId, category.id);
  await send("/move Artifacts", mid);
  assert.equal(s.get(key).categoryId, "artifact");
  assert.equal(live(key).mid, mid);
  await press(key, "tick", 0);
  assert.ok(s.get(key).artifact.sections[0].items[0].done);
});
