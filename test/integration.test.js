import { randomBytes } from "node:crypto";
import { signedLaunch } from "./telegram-fixture.js";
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
  const app = createApp(service, env);
  const server = app.listen(0, "127.0.0.1");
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
  return { api, service, base, env, app };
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
async function harness(t, onCall) {
  const { env, service, api } = await setup(t);
  const calls = [];
  const bot = createBot(service, env, async (method, args) => {
    calls.push({ method, ...args });
    onCall?.(method, args);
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
  return { run, calls, service, bot, api };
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
  assert.ok(!calls.some((c) => c.method === "pinChatMessage"));
  await run(1, "", "approve:3");
  assert.ok(service.scoped(3).bot("home").mid);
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

test("startup and /start pin one private, user-scoped Home per approved Telegram account", async (t) => {
  const { bot, service, run, calls } = await harness(t);
  service.register(3, "Pending");
  service.register("dev-test", "Web", true);
  await service.scoped(1).capture({ body: "Only Alice" });
  await service.scoped(2).capture({ body: "Only Bob" });
  await Promise.all([bot.syncHomes(), run(1, "/start")]);
  await bot.syncHomes();
  for (const [id, own, other] of [
    ["1", "Alice", "Bob"],
    ["2", "Bob", "Alice"],
  ]) {
    const { mid } = service.scoped(id).bot("home");
    const message = calls[mid - 1];
    assert.equal(message.chat_id, id);
    assert.ok(message.text.includes(own));
    assert.ok(!message.text.includes(other));
    assert.deepEqual(
      calls.filter((c) => c.method === "pinChatMessage" && c.chat_id === id),
      [
        {
          method: "pinChatMessage",
          chat_id: id,
          message_id: mid,
          disable_notification: true,
        },
      ],
    );
  }
  assert.ok(!calls.some((c) => c.chat_id === "3" || c.chat_id === "dev-test"));
  assert.equal(
    calls.filter((c) => c.text?.includes("Noggin · Home")).length,
    2,
  );
  const count = calls.length;
  await run(1, "/home", null, null, { chat: { id: 1, type: "group" } });
  await run(1, "/home", null, null, { chat: { id: 2, type: "private" } });
  assert.equal(calls.length, count);
});

test("Home pages newest first in place, opens details separately and goes back", async (t) => {
  const { service, run, calls } = await harness(t);
  const s = service.scoped(1);
  for (let i = 1; i <= 10; i++)
    await s.capture({ body: "Memo " + i, kind: "note" });
  await service.scoped(2).capture({ body: "Secret", kind: "note" });
  await run(1, "/home");
  const { mid } = s.bot("home");
  const home = calls[mid - 1];
  const tap = (message, match) =>
    run(
      1,
      "",
      message.reply_markup.inline_keyboard
        .flat()
        .find((b) => match.test(b.text)).callback_data,
      null,
      { message_id: mid },
    );
  const empty = await tap(home, /Tasks/);
  assert.equal(empty.message_id, mid);
  assert.equal(empty.text, "✅ Tasks · 0\n  · nothing yet");
  assert.equal((await tap(empty, /Back/)).text, home.text);
  const page = await tap(home, /Notes/);
  assert.equal(page.method, "editMessageText");
  assert.equal(page.message_id, mid);
  assert.match(page.text, /Notes · 10.*1 of 2/s);
  assert.equal(page.reply_markup.inline_keyboard[0][0].text, "Memo 10");
  assert.doesNotMatch(JSON.stringify(page), /Secret/);
  const detail = await tap(page, /Memo 10/);
  assert.equal(detail.method, "sendMessage");
  assert.match(detail.text, /Memo 10/);
  const last = await tap(page, /Older/);
  assert.equal(last.message_id, mid);
  assert.deepEqual(
    last.reply_markup.inline_keyboard.slice(0, 2).map(([b]) => b.text),
    ["Memo 2", "Memo 1"],
  );
  const newer = await tap(last, /Newer/);
  assert.deepEqual(newer, page);
  const back = await tap(newer, /Back/);
  assert.equal(back.message_id, mid);
  assert.equal(back.text, home.text);
  assert.deepEqual(back.reply_markup, home.reply_markup);
});

test("Telegram and HTTP changes debounce per chat and skip identical Home edits", async (t) => {
  const { run, calls, api, service } = await harness(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  async function advance(ms) {
    t.mock.timers.tick(ms);
    await new Promise((resolve) => setImmediate(resolve));
  }
  await run(1, "/home");
  const { mid } = service.scoped(1).bot("home");
  const edits = () => calls.filter((c) => c.method === "editMessageText");
  const { item } = await api(1, "/items", "POST", { body: "A draft" }, 201);
  await advance(800);
  await api(1, "/items/" + item.id, "PATCH", { body: "Revised draft" });
  await run(1, "From Telegram");
  await advance(800);
  assert.equal(edits().length, 0);
  await advance(500);
  assert.equal(edits().length, 1);
  assert.match(edits()[0].text, /From Telegram.*Revised draft/s);
  await api(1, "/items/" + item.id, "PATCH", { pinned: true });
  await advance(1500);
  assert.equal(edits().length, 1);
  const { undo } = await api(1, "/items/" + item.id, "DELETE");
  await advance(1500);
  assert.doesNotMatch(edits()[1].text, /draft/);
  await api(1, "/undo/" + undo, "POST", {});
  await advance(1500);
  assert.equal(edits()[2].text, edits()[0].text);
  assert.ok(edits().every((c) => c.chat_id === "1" && c.message_id === mid));
  assert.equal(calls.filter((c) => c.method === "pinChatMessage").length, 1);
});

test("missing or uneditable Home is replaced once, even when pinning fails", async (t) => {
  let failure;
  const { service, run, calls, bot } = await harness(t, (method) => {
    if (method === "pinChatMessage") throw Error("Forbidden");
    if (method === "editMessageText" && failure) throw Error(failure);
  });
  await run(1, "/start");
  const s = service.scoped(1);
  const sent = () =>
    calls.filter(
      (c) => c.method === "sendMessage" && c.text.includes("Noggin · Home"),
    );
  assert.equal(sent().length, 1);
  for (const error of [
    "message to edit not found",
    "message can't be edited",
  ]) {
    const { mid } = s.bot("home");
    const count = sent().length;
    await s.capture({ body: "A change" });
    failure = "Too Many Requests";
    await bot.refresh("1");
    assert.equal(sent().length, count);
    failure = "Bad Request: " + error;
    await Promise.all([bot.refresh("1"), bot.refresh("1")]);
    const next = s.bot("home").mid;
    assert.notEqual(next, mid);
    assert.equal(sent().length, count + 1);
    assert.equal(calls.at(-1).method, "pinChatMessage");
    assert.equal(calls.at(-1).message_id, next);
    await bot.refresh("1");
    assert.equal(sent().length, count + 1);
  }
});
const origin = "https://example.org";
const miniAppEnv = {
  PUBLIC_BASE_URL: origin,
  TELEGRAM_BOT_TOKEN: randomBytes(32).toString("hex"),
};
const signed = (id, date) =>
  signedLaunch(miniAppEnv.TELEGRAM_BOT_TOKEN, id, date);
function launch(base, initData, headers = {}) {
  return fetch(base + "/api/v1/auth/telegram", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin, ...headers },
    body: JSON.stringify({ initData }),
  });
}

test("Mini App accepts signed data, issues an HTTPS cookie and enforces origin and scope", async (t) => {
  const { base, service } = await setup(t, miniAppEnv);
  service.register(3, "Sam");
  service.moderate(1, "3", "approved");
  const r = await launch(base, signed(3));
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), service.user(3));
  const setCookie = r.headers.get("set-cookie");
  assert.match(
    setCookie,
    /^noggin=.*Max-Age=2592000; Path=\/; .*HttpOnly; Secure; SameSite=None/,
  );
  const cookie = setCookie.split(";")[0];
  const me = base + "/api/v1/me";
  const get = () => fetch(me, { headers: { cookie } });
  assert.equal((await (await get()).json()).id, "3");
  const crossSite = await fetch(me, {
    headers: { cookie, "Sec-Fetch-Site": "cross-site" },
  });
  assert.equal(crossSite.status, 403);
  const write = (headers) =>
    fetch(me, {
      method: "PATCH",
      headers: { cookie, "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ theme: "dark" }),
    });
  for (const headers of [
    { origin: "https://web.telegram.org" },
    { origin: "null" },
    { "Sec-Fetch-Site": "cross-site" },
    {},
  ])
    assert.equal((await write(headers)).status, 403);
  assert.equal(service.user(3).settings.theme, "system");
  assert.equal((await write({ origin })).status, 200);
  assert.equal(service.user(3).settings.theme, "dark");
  assert.equal(service.user(1).settings.theme, "system");
  const foreign = await launch(base, signed(1), {
    Origin: "https://other.example",
  });
  assert.equal(foreign.status, 403);
  assert.equal(foreign.headers.get("set-cookie"), null);
  const logout = await fetch(base + "/api/v1/session", {
    method: "DELETE",
    headers: { cookie, origin },
  });
  assert.equal(logout.status, 200);
  assert.match(
    logout.headers.get("set-cookie"),
    /^noggin=; .*Secure; SameSite=None/,
  );
  assert.equal((await get()).status, 401);
  const second = await launch(base, signed(3));
  service.moderate(1, "3", "blocked");
  const revoked = await fetch(me, {
    headers: { cookie: second.headers.get("set-cookie").split(";")[0] },
  });
  assert.equal(revoked.status, 401);
});

test("only Telegram Web can embed the HTTPS shell and scripts stay local", async (t) => {
  const { base, app } = await setup(t, miniAppEnv);
  // Provide a shell when running tests before the first Vite build.
  app.get("/", (_, res) => res.send("<!doctype html>"));
  const policy = async (path, dest) =>
    (
      await fetch(base + path, {
        headers: { "Sec-Fetch-Dest": dest },
      })
    ).headers.get("content-security-policy");
  for (const [path, dest] of [
    ["/", "document"],
    ["/api/v1/me", "iframe"],
  ]) {
    const csp = await policy(path, dest);
    assert.match(csp, /frame-ancestors 'none';/);
    assert.doesNotMatch(csp, /telegram\.org/);
  }
  const csp = await policy("/", "iframe");
  assert.match(csp, /frame-ancestors https:\/\/web\.telegram\.org;/);
  assert.match(csp, /default-src 'self';/);
  assert.doesNotMatch(csp, /script-src/);
});

test("Mini App rejects altered, malformed, duplicate, expired and future data", async (t) => {
  const { base } = await setup(t, miniAppEnv);
  const valid = signed(1);
  const now = Math.floor(Date.now() / 1000);
  for (const data of [
    undefined,
    {},
    "",
    valid.replace("id%22%3A1", "id%22%3A2"),
    valid.replace("example", "altered"),
    valid.replace("hash=", "hash=z"),
    valid + "&user=other",
    valid + "&hash=other",
    signed("1"),
    signed(1, "invalid"),
    signed(1, now - 3601),
    signed(1, now + 60),
  ]) {
    const r = await launch(base, data);
    assert.equal(r.status, 401);
    assert.equal(r.headers.get("set-cookie"), null);
  }
  assert.equal((await launch(base, signed(1, now + 10))).status, 200);
});

test("Mini App never registers unknown users or signs in pending or blocked users", async (t) => {
  const { base, service } = await setup(t, miniAppEnv);
  service.register(3, "Pending");
  service.register(4, "Blocked");
  service.moderate(1, "4", "blocked");
  for (const [id, message] of [
    [3, /request/],
    [4, /blocked/],
    [5, /\/start.*wait/],
  ]) {
    const r = await launch(base, signed(id));
    assert.equal(r.status, 403);
    assert.equal(r.headers.get("set-cookie"), null);
    assert.match((await r.json()).error, message);
  }
  assert.equal(service.user(5), undefined);
});

test("Mini App fails closed without the token and uses Lax on local HTTP", async (t) => {
  const { base, env } = await setup(t);
  const headers = { Origin: base };
  const disabled = await launch(base, signed(1), headers);
  assert.equal(disabled.status, 503);
  assert.equal(disabled.headers.get("set-cookie"), null);
  env.TELEGRAM_BOT_TOKEN = miniAppEnv.TELEGRAM_BOT_TOKEN;
  const r = await launch(base, signed(1), headers);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("set-cookie"), /HttpOnly; SameSite=Lax/);
  assert.doesNotMatch(r.headers.get("set-cookie"), /Secure/);
});

test("HTTPS menu, pinned Home and /login launch the Mini App and retain a private browser link", async (t) => {
  const { env, service } = await setup(t, miniAppEnv);
  const calls = [];
  const bot = createBot(service, env, async (method, args) => {
    calls.push({ method, ...args });
    return { message_id: calls.length };
  });
  const button = { text: "Open Noggin", web_app: { url: origin } };
  await bot.setMenu();
  assert.deepEqual(calls[0], {
    method: "setChatMenuButton",
    menu_button: { type: "web_app", ...button },
  });
  const message = { from: { id: 1 }, chat: { id: 1, type: "private" } };
  for (const text of ["/home", "/login"]) {
    await bot.handle({ message: { ...message, text } });
    const rows = calls.findLast((c) => c.method === "sendMessage").reply_markup
      .inline_keyboard;
    assert.deepEqual(
      rows.flat().find((b) => b.web_app),
      button,
    );
    if (text === "/login") {
      const url = new URL(rows.flat().find((b) => b.url).url);
      assert.equal(url.origin + url.pathname, origin + "/auth/magic");
      assert.equal(
        service.authenticate(url.searchParams.get("token"), true).id,
        "1",
      );
    }
  }
});
