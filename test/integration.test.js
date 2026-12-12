import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { provider } from "../server/providers.js";
import { createService } from "../server/service.js";
import { createApp } from "../server/http.js";
import { createBot } from "../server/bot.js";

const image = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
async function setup(t, extra = {}) {
  const env = {
    DATA_DIR: mkdtempSync(tmpdir() + "/noggin"),
    ADMIN_TELEGRAM_IDS: "1,2",
    ...extra,
  };
  const service = createService(env);
  const server = createApp(service, env).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
    service.close();
    rmSync(env.DATA_DIR, { recursive: true });
  });
  const tokens = { 1: service.issue(1), 2: service.issue(2) };
  const base = "http://127.0.0.1:" + server.address().port;
  async function api(user, path, method = "GET", body, status = 200) {
    const form = body instanceof FormData;
    const response = await fetch(base + "/api/v1" + path, {
      method,
      headers: {
        Authorization: "Bearer " + tokens[user],
        ...(!form && { "Content-Type": "application/json" }),
      },
      body: form ? body : JSON.stringify(body),
    });
    assert.equal(response.status, status, method + " " + path);
    return response.headers.get("content-type")?.includes("json")
      ? response.json()
      : Buffer.from(await response.arrayBuffer());
  }
  return { api, service, base, env };
}
test("API isolates read, mutation, search, deletion, lists, undo and downloads", async (t) => {
  const { api } = await setup(t);
  const f = new FormData();
  f.set("body", "private apples");
  f.set("kind", "shopping");
  f.set("file", new Blob([image]), "image.png");
  const { item, undo } = await api(1, "/items", "POST", f, 201);
  const path = "/items/" + item.id;
  assert.deepEqual(await api(1, path + "/attachment"), image);
  assert.equal((await api(1, "/items?q=private")).length, 1);
  for (const url of [
    "/items",
    "/items?q=private",
    "/lists/shopping",
    "/lists/todo",
  ])
    assert.deepEqual(await api(2, url), []);
  await api(2, path, "GET", undefined, 404);
  await api(2, path, "PATCH", { body: "Other" }, 404);
  await api(2, path, "PATCH", { entry: item.entries[0].id }, 404);
  await api(2, path, "DELETE", undefined, 404);
  await api(2, path + "/attachment", "GET", undefined, 404);
  await api(2, "/undo/" + undo, "POST", {}, 404);
  await api(2, "/lists/shopping/clear", "POST", {});
  assert.equal((await api(1, path)).body, "private apples");
  await api(0, path, "GET", undefined, 401);
});
test("magic links are single-use, sessions revoked on block, dev route disabled", async (t) => {
  const { service, api, base } = await setup(t, {
    PUBLIC_BASE_URL: "https://example.org",
  });
  service.register(3, "Sam");
  service.moderate(1, "3", "approved");
  const token = service.issue(3, "magic");
  const url = base + "/auth/magic?token=" + token;
  const r = await fetch(url, { redirect: "manual" });
  assert.match(r.headers.get("set-cookie"), /HttpOnly; Secure; SameSite=Lax/);
  assert.match(
    (await fetch(url, { redirect: "manual" })).headers.get("location"),
    /expired/,
  );
  const { token: bearer } = await api(0, "/session", "POST", {
    token: service.issue(3, "magic"),
  });
  assert.equal(service.authenticate(bearer).id, "3");
  service.moderate(2, "3", "blocked");
  assert.throws(() => service.authenticate(bearer));
  await api(1, "/dev/login", "POST", {}, 404);
});
test("One Thing, tiny steps, undo, settings and credential rejection", async (t) => {
  const { api } = await setup(t);
  const create = (body) => api(1, "/items", "POST", { body }, 201);
  const { item } = await create("Call Sam");
  assert.equal(item.state, "now");
  const second = (await create("Write notes")).item;
  const path = "/items/" + item.id;
  const stuck = await api(1, path, "PATCH", { action: "stuck" });
  assert.ok(stuck.item.short && stuck.item.tiny.length >= 3);
  const { undo } = await api(1, path, "PATCH", { action: "skip" });
  assert.equal((await api(1, "/items/" + second.id)).state, "now");
  await api(1, "/undo/" + undo, "POST", {});
  assert.equal((await api(1, path)).state, "now");
  await api(1, "/items", "POST", { body: "pin: 1234" }, 422);
  await api(1, path, "PATCH", { body: "pw: other" }, 422);
  assert.equal((await api(1, path)).body, "Call Sam");
  await api(1, "/me", "PATCH", { timezone: "No/Such" }, 400);
  assert.equal(
    (await api(1, "/me", "PATCH", { nudges: 3 })).settings.nudges,
    3,
  );
});
async function harness(t) {
  const { env, service } = await setup(t);
  const calls = [];
  const bot = createBot(service, env, async (method, args) => {
    calls.push({ method, ...args });
    return { message_id: calls.length };
  });
  async function run(id, text, data, reply, extra = {}) {
    const message = {
      message_id: 99,
      chat: { id, type: "private" },
      from: { id, first_name: "Jo" },
      text,
      reply_to_message: reply ? { message_id: reply } : undefined,
      ...extra,
    };
    await bot.handle(
      data
        ? { callback_query: { message, from: message.from, data } }
        : { message },
    );
    return calls.at(-1);
  }
  return { run, calls, service, bot };
}
test("bot isolates reads, updates, reply edits, delete, list, search, and file sends", async (t) => {
  const { run, calls, service } = await harness(t);
  const s = service.scoped(1);
  const { item: x } = await s.capture({ body: "private apples" }, image);
  await run(1, "", "open:" + x.id);
  const message = calls.length;
  for (const op of [
    "open",
    "edit",
    "delete",
    "file",
    "pin",
    "archive",
    "done",
    "kind",
    "tick",
  ]) {
    const r = await run(
      2,
      "",
      op + ":" + x.id + ":" + (op === "kind" ? "note" : x.entries[0].id),
    );
    assert.match(r.text, /Couldn’t find/);
  }
  assert.doesNotMatch((await run(2, "/find private")).text, /private/);
  assert.doesNotMatch(JSON.stringify(await run(2, "/shop")), /private/);
  await run(2, "mine", null, message);
  assert.equal(s.get(x.id).body, "private apples");
  assert.equal(s.get(x.id).entries[0].checked, false);
  assert.ok(!calls.some((c) => c.method === "sendPhoto"));
});
test("bot onboarding, credentials, note replacement and live lists", async (t) => {
  const { run, service, calls } = await harness(t);
  await run(3, "/start");
  assert.equal(service.user(3).status, "pending");
  await run(1, "", "approve:3");
  assert.equal(service.user(3).status, "approved");
  await run(3, "password: 1234");
  assert.equal(calls.at(-2).method, "deleteMessage");
  assert.equal((await service.scoped(3).items()).length, 0);
  await run(3, "First thought");
  const reply = await run(3, "New thought", null, calls.length);
  assert.match(reply.text, /Updated/);
  await run(3, "", reply.reply_markup.inline_keyboard.at(-1)[0].callback_data);
  assert.equal((await service.scoped(3).items())[0].body, "First thought");
  await run(3, "milk, eggs and bread");
  const shop = await run(3, "/shop");
  const r = await run(
    3,
    "",
    shop.reply_markup.inline_keyboard[0][0].callback_data,
  );
  assert.equal(r.method, "editMessageText");
  assert.match(r.text, /2 left/);
  await run(3, "", "block:1");
  assert.equal(service.user(1).status, "approved");
});
test("transcription uploads opus and oga files as voice.ogg", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const ai = provider(
    { AI_API_KEY: "fixture", AI_TRANSCRIBE_MODEL: "test" },
    db,
  );
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ text: "Hello" }),
  );
  for (const ext of ["opus", "oga"]) {
    await ai.transcribe(Buffer.from("audio"), "audio/ogg; codecs=opus", ext);
  }
  assert.deepEqual(
    fetch.mock.calls.map((call) => call.arguments[1].body.get("file").name),
    ["voice.ogg", "voice.ogg"],
  );
});
test("chat requests use the completion limit and only send configured reasoning effort", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      choices: [{ message: { content: '{"kind":"task","minutes":18}' } }],
    }),
  );
  for (const effort of [undefined, "", "low", "none"]) {
    const { service } = await setup(t, {
      AI_API_KEY: "fixture",
      AI_REASONING_EFFORT: effort,
    });
    const { item } = await service.scoped(1).capture({ body: "An idea" });
    assert.equal(item.minutes, 18);
    const body = JSON.parse(fetch.mock.calls.at(-1).arguments[1].body);
    assert.equal(body.max_completion_tokens, 1200);
    assert.ok(!Object.hasOwn(body, "max_tokens"));
    if (effort) assert.equal(body.reasoning_effort, effort);
    else assert.ok(!Object.hasOwn(body, "reasoning_effort"));
  }
});
test("HTTP 400 warns without exposing the key or capture and falls back to local rules", async (t) => {
  const key = "fixture-secret";
  const body = "Call the dentist";
  const { service } = await setup(t, { AI_API_KEY: key });
  const warn = t.mock.method(console, "warn", () => {});
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(
      {
        error: {
          message: `Unsupported parameter: 'max_tokens'. ${key} ${body}`,
        },
      },
      { status: 400 },
    ),
  );
  const { item } = await service.scoped(1).capture({ body });
  assert.equal(item.kind, "task");
  const logs = warn.mock.calls
    .map((call) => call.arguments.join(" "))
    .join("\n");
  assert.match(logs, /400.*Unsupported parameter: 'max_tokens'/);
  assert.ok(!logs.includes(key));
  assert.ok(!logs.includes(body));
});
test("optional provider validates JSON, retries, accounts for usage and observes the cap", async (t) => {
  const { service } = await setup(t, {
    AI_API_KEY: "fixture",
    AI_MONTHLY_BUDGET_USD: "0.001",
  });
  let requests = 0,
    warnings = 0;
  const warn = t.mock.method(console, "warn", () => {});
  service.events.on("budget", () => warnings++);
  t.mock.method(globalThis, "fetch", async () => {
    requests++;
    return Response.json({
      usage: { total_tokens: 600 },
      choices: [
        {
          message: {
            content: JSON.stringify(
              requests === 1 ? { kind: "oops" } : { kind: "task", minutes: 18 },
            ),
          },
        },
      ],
    });
  });
  const s = service.scoped(1);
  await assert.rejects(s.capture({ body: "password: pretend" }));
  assert.equal(requests, 0);
  const { item } = await s.capture({ body: "Something ambiguous" });
  assert.equal(item.minutes, 18);
  assert.equal(
    (await s.capture({ body: "A simple thought" })).item.kind,
    "note",
  );
  await s.items("something");
  assert.equal(requests, 2);
  assert.equal(warnings, 1);
  assert.equal(warn.mock.callCount(), 1);
  assert.match(warn.mock.calls[0].arguments[0], /invalid JSON/);
});
test("recipe conversion, list clearing, archive, undo conflicts and search ownership", async (t) => {
  const { api } = await setup(t);
  const { item } = await api(
    1,
    "/items",
    "POST",
    {
      body: "Lemon pasta\nIngredients:\n1 lemon, zest and juice\n200g pasta\nSteps:\nMix.",
    },
    201,
  );
  const { item: list } = await api(1, "/items/" + item.id, "PATCH", {
    action: "ingredients",
  });
  assert.equal(list.entries.length, 2);
  const { undo } = await api(1, "/items/" + list.id, "PATCH", {
    entry: list.entries[0].id,
  });
  const clear = await api(1, "/lists/shopping/clear", "POST", {});
  assert.equal((await api(1, "/lists/shopping")).length, 1);
  await api(1, "/undo/" + undo, "POST", {}, 409);
  await api(1, "/undo/" + clear.undo, "POST", {});
  assert.equal((await api(1, "/lists/shopping")).length, 2);
  assert.equal((await api(1, "/items?q=that+pasta+recipe")).length, 1);
  assert.equal((await api(2, "/items?q=that+pasta+recipe")).length, 0);
});
test("bot login, settings, live updates and One Thing", async (t) => {
  const { run, calls, service, bot } = await harness(t);
  const r = await run(1, "/login");
  const token = new URL(
    r.reply_markup.inline_keyboard[0][0].url,
  ).searchParams.get("token");
  assert.equal(service.authenticate(token, true).id, "1");
  await run(1, "", "set:nudges:3");
  assert.equal(service.user(1).settings.nudges, 3);
  await run(1, "Call the dentist");
  const now = await run(1, "What should I do now?");
  assert.match(now.text, /dentist/);
  const stuck = await run(
    1,
    "",
    now.reply_markup.inline_keyboard[0][1].callback_data,
  );
  assert.match(stuck.text, /Just start/);
  const shop = await run(1, "what's on my shopping list");
  assert.match(shop.text, /Shopping/);
  await service.scoped(1).capture({ body: "buy mushrooms" });
  await bot.refresh("1");
  assert.ok(
    calls.some(
      (c) =>
        c.method === "editMessageText" &&
        JSON.stringify(c.reply_markup).includes("mushrooms"),
    ),
  );
});
test("audio without keys stays playable with range requests", async (t) => {
  const { service, base } = await setup(t);
  const wav = Buffer.alloc(400);
  wav.write("RIFF");
  wav.write("WAVEfmt ", 8);
  const { item } = await service.scoped(1).capture({}, wav);
  assert.equal(item.body, "Voice note, not transcribed yet");
  const r = await fetch(base + "/api/v1/items/" + item.id + "/attachment", {
    headers: {
      authorization: "Bearer " + service.issue(1),
      range: "bytes=0-9",
    },
  });
  assert.equal(r.status, 206);
  assert.equal((await r.arrayBuffer()).byteLength, 10);
});
