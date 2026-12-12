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

test("category API groups, reorders, hides and restores safely, with owner-only paths and undo", async (t) => {
  const { api } = await setup(t);
  const create = (data) => api(1, "/categories", "POST", data, 201);
  const { category: parent } = await create({
    name: "Gifts",
    emoji: "🎁",
    position: 1,
  });
  const { category: child } = await create({
    parentId: parent.id,
    name: "Family",
  });
  const path = "/categories/" + parent.id;
  const { item } = await api(
    1,
    "/items",
    "POST",
    { body: "A mug", categoryId: parent.id, subcategoryId: child.id },
    201,
  );
  const { item: other } = await api(
    2,
    "/items",
    "POST",
    { body: "Another thought" },
    201,
  );
  assert.equal((await api(1, "/categories"))[1].id, parent.id);
  assert.equal((await api(1, path)).subcategories[0].id, child.id);
  const changed = await api(1, path, "PATCH", {
    name: "Presents",
    color: "#123abc",
    position: 0,
    emoji: "🎂",
  });
  assert.deepEqual((await api(1, "/categories"))[0], changed.category);
  for (const filter of [
    "categoryId=" + parent.id,
    "subcategoryId=" + child.id,
  ]) {
    assert.deepEqual(await api(1, "/items?" + filter), [item]);
    await api(2, "/items?" + filter, "GET", undefined, 404);
  }
  assert.deepEqual(await api(1, "/items?categoryId=note"), []);
  await api(
    1,
    "/items/" + item.id,
    "PATCH",
    { categoryId: "note", subcategoryId: child.id },
    400,
  );
  await api(1, "/categories/note", "DELETE", undefined, 400);
  assert.equal((await api(2, "/categories")).length, 9);
  for (const key of [parent.id, child.id]) {
    for (const method of ["GET", "DELETE", "PATCH"])
      await api(
        2,
        "/categories/" + key,
        method,
        method === "PATCH" ? { name: "Changed" } : undefined,
        404,
      );
    await api(2, "/categories", "POST", { parentId: key, name: "Mine" }, 404);
  }
  for (const data of [
    { categoryId: parent.id },
    { subcategoryId: child.id },
    { categoryId: "note", subcategoryId: child.id },
  ]) {
    await api(2, "/items", "POST", { body: "Other", ...data }, 404);
    await api(2, "/items/" + other.id, "PATCH", data, 404);
  }
  await api(2, "/items/" + item.id, "PATCH", { categoryId: "note" }, 404);
  assert.deepEqual(await api(2, "/items/" + other.id), other);
  await api(1, path, "PATCH", { archived: true });
  await api(1, "/items/" + item.id, "PATCH", { categoryId: parent.id }, 400);
  assert.deepEqual(await api(1, "/items"), [item]);
  await api(1, path, "PATCH", { archived: false });
  const { undo } = await api(1, path, "DELETE");
  assert.equal((await api(1, "/items/" + item.id)).categoryId, "note");
  await api(2, "/undo/" + undo, "POST", {}, 404);
  await api(1, "/undo/" + undo, "POST", {});
  assert.deepEqual(await api(1, "/items/" + item.id), item);
  assert.equal((await api(1, path)).name, "Presents");
  const edited = await api(1, "/items/" + item.id, "PATCH", {
    body: "A blue mug",
  });
  assert.equal(edited.item.subcategoryId, child.id);
});

test("Telegram category commands, replies, inline manager and move picker edit in place", async (t) => {
  const { service, run, calls } = await harness(t);
  const s = service.scoped(1);
  const send = (text) => run(1, text);
  const tap = async (card, name) => {
    const button = card.reply_markup.inline_keyboard
      .flat()
      .find((b) => name.test(b.text));
    assert.ok(button, String(name));
    const result = await run(1, "", button.callback_data);
    if (!result.reply_markup.force_reply) {
      assert.equal(result.method, "editMessageText");
      assert.equal(result.message_id, 99);
    }
    return result;
  };
  await send("make a category called Gift ideas");
  await send("rename category Gift ideas to Presents");
  await send("new category Gift ideas 🎁");
  await send("add subcategory Dinners to Recipes");
  const dinner = s.category("recipe").subcategories[0];
  const manager = await send("/categories");
  assert.deepEqual(
    manager.reply_markup,
    (await send("what categories do I have?")).reply_markup,
  );
  assert.equal((await s.items()).length, 0);
  let card = await tap(manager, /🎁 Gift ideas/);
  card = await tap(card, /Move up/);
  const gift = s.categories().at(-2);
  assert.equal(gift.name, "Gift ideas");
  card = await tap(card, /Colour/);
  card = await tap(card, /Rose/);
  assert.notEqual(s.category(gift.id).color, gift.color);
  const forced = await tap(card, /Rename/);
  assert.equal(forced.reply_markup.force_reply, true);
  card = await run(1, "Wish list", null, calls.length);
  assert.equal(card.message_id, 99);
  assert.equal(card.method, "editMessageText");
  assert.match(card.text, /Wish list/);
  await tap(card, /Emoji/);
  card = await run(1, "🌟", null, calls.length);
  assert.match(card.text, /🌟/);
  await tap(card, /Add subcategory/);
  card = await run(1, "Books", null, calls.length);
  assert.match(card.text, /Books/);
  assert.equal(s.category(gift.id).subcategories.length, 1);
  await send("hide Wish list");
  assert.ok(s.category(gift.id).archived);
  await send("restore Wish list");
  assert.equal(s.category(gift.id).archived, false);
  const first = await send("A dinner idea");
  const mid = calls.length;
  const original = s.bot("lastItem");
  await send("A separate note");
  const last = s.bot("lastItem");
  card = await run(1, "move this to Recipes › Dinners", null, mid);
  assert.match(card.text, /Recipes › Dinners/);
  assert.equal(s.get(original).body, "A dinner idea");
  assert.equal(s.get(original).subcategoryId, dinner.id);
  assert.equal(s.get(last).categoryId, "note");
  await send("move this to Wish list");
  assert.equal(s.get(original).categoryId, gift.id);
  card = await tap(first, /Move/);
  card = await tap(card, /Recipes/);
  card = await tap(card, /Dinners/);
  assert.match(card.text, /Recipes › Dinners/);
  await tap(card, /Undo/);
  assert.equal(s.get(original).categoryId, gift.id);
  const confirm = await send("delete category Wish list");
  assert.ok(s.category(gift.id));
  card = await tap(confirm, /Yes, delete/);
  assert.equal(s.get(original).categoryId, "note");
  await tap(card, /Undo/);
  assert.equal(s.get(original).categoryId, gift.id);
  for (const body of [
    "hide the surprise before Saturday",
    "I should make a category called Places",
    "rename my file to Gifts",
  ])
    assert.equal((await send(body)).text.includes(body), true);
  await run(1, "new category Flowers", null, null, {
    forward_origin: { type: "user" },
  });
  assert.equal(s.get(s.bot("lastItem")).body, "new category Flowers");
});

test("Telegram rejects forged category callbacks, moves, reply prompts and undo across accounts", async (t) => {
  const { service, run, calls } = await harness(t);
  const a = service.scoped(1),
    b = service.scoped(2);
  const { category, undo } = a.createCategory({ name: "Only Alex" });
  const id = category.id;
  const sub = a.createCategory({ parentId: id, name: "Nested" }).category.id;
  const { item: mine } = await a.capture({ body: "A thought" });
  const { item: other } = await b.capture({ body: "My thought" });
  await run(1, "", "catAsk:" + id + ":name");
  await run(2, "Something else", null, calls.length);
  for (const cb of [
    "cat:" + id,
    "cat:" + sub,
    "catHide:" + id,
    "catRemove:" + id,
    "catColor:" + id + ":1",
    "catAsk:" + id + ":name",
    "catUp:" + id,
    "move:" + mine.id,
    "move:" + other.id + ":" + id,
    "place:" + other.id + ":" + id,
    "place:" + other.id + ":note:" + sub,
    "place:" + mine.id + ":task",
    "undo:" + undo,
  ]) {
    const result = await run(2, "", cb);
    assert.match(result.text, /Couldn’t find/);
    assert.doesNotMatch(JSON.stringify(result), /Only Alex|Nested/);
  }
  assert.deepEqual(a.category(id), {
    ...category,
    subcategories: [a.category(sub)],
  });
  assert.equal(a.get(mine.id).revision, mine.revision);
  assert.equal(b.get(other.id).revision, other.revision);
  assert.equal(b.categories().length, 9);
});

test("web and chat category updates refresh the same pinned Home", async (t) => {
  const { service, run, api, calls } = await harness(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await run(1, "/home");
  const mid = service.scoped(1).bot("home").mid;
  const latest = async () => {
    t.mock.timers.tick(1400);
    await new Promise((resolve) => setImmediate(resolve));
    return calls
      .filter((c) => c.method === "editMessageText" && c.message_id === mid)
      .at(-1);
  };
  await api(1, "/categories", "POST", { name: "Reading", position: 0 }, 201);
  assert.match((await latest()).text, /Reading · 0.*Tasks/s);
  await run(1, "hide Reading");
  assert.doesNotMatch((await latest()).text, /Reading/);
  assert.equal(service.scoped(1).bot("home").mid, mid);
});

test("Telegram registers the three category commands for everyone and each admin", async (t) => {
  const { bot, calls, service } = await harness(t);
  await bot.registerCommands();
  assert.deepEqual(
    calls.map((c) => c.scope?.chat_id),
    [undefined, ...service.admins],
  );
  for (const { method, scope, commands } of calls) {
    assert.equal(method, "setMyCommands");
    const names = commands.map((c) => c.command);
    for (const name of ["categories", "newcategory", "move"])
      assert.ok(names.includes(name));
    assert.equal(names.includes("users"), Boolean(scope));
  }
});

test("ordinary notes, forwarded text and reply edits cannot trigger category management", async (t) => {
  const { service, run, calls } = await harness(t);
  const s = service.scoped(1);
  s.createCategory({ name: "Gifts" });
  const before = s.categories();
  const notes = [
    "New category ideas for the book club",
    "Hide Gifts in the cupboard",
    "Delete category labels from the spreadsheet",
    "Rename category heading to something shorter",
    "Add subcategory tags to the invoice",
    "Move this to the attic",
    "Make a category called Gifts\nDiscuss it with Alex",
    "Remember to make a category called Music",
  ];
  for (const body of notes) {
    await run(1, body);
    assert.equal(s.get(s.bot("lastItem")).body, body);
  }
  await run(1, "make a category called Music", null, null, {
    forward_origin: { type: "user" },
  });
  const key = s.bot("lastItem");
  assert.equal(s.get(key).body, "make a category called Music");
  await run(1, "hide Gifts", null, calls.length);
  assert.equal(s.get(key).body, "hide Gifts");
  assert.equal((await s.items()).length, notes.length + 1);
  assert.deepEqual(s.categories(), before);
});

test("Telegram slash commands and manager handle typed creation, ordering, hiding and cancelled deletion", async (t) => {
  const { service, run, calls } = await harness(t);
  const s = service.scoped(1);
  const tap = (card, label) => {
    const button = card.reply_markup.inline_keyboard
      .flat()
      .find((b) => b.text.includes(label));
    assert.ok(button, label);
    return run(1, "", button.callback_data);
  };
  await run(1, "/newcategory Music 🎵");
  let card = await tap(await run(1, "/newcategory"), "Tasks");
  assert.ok(card.reply_markup.force_reply);
  card = await run(1, "Rehearsal", null, calls.length);
  const folder = s.categories().at(-1);
  assert.equal(folder.kind, "task");
  card = await tap(card, "Move up");
  assert.equal(s.categories().at(-2).id, folder.id);
  card = await tap(card, "Move down");
  assert.equal(s.categories().at(-1).id, folder.id);
  card = await tap(card, "Hide");
  assert.equal(s.category(folder.id).archived, true);
  card = await tap(card, "Restore");
  assert.equal(s.category(folder.id).archived, false);
  card = await tap(card, "Delete");
  await tap(card, "Cancel");
  assert.equal(s.category(folder.id).name, "Rehearsal");
  await run(1, "Run through the chorus", null, null, { message_id: 101 });
  const key = s.bot("lastItem");
  await run(1, "A second thought");
  await run(1, "/move Rehearsal", null, 101);
  assert.equal(s.get(key).categoryId, folder.id);
  assert.equal(s.list("todo")[0].id, key);
  await tap(await run(1, "/move"), "Music");
  assert.equal(s.get(key).kind, "note");
  assert.equal(s.category(s.get(key).categoryId).name, "Music");
});

test("Telegram pages category buttons on the same Home and opens a custom group", async (t) => {
  const { service, run, calls } = await harness(t);
  const s = service.scoped(1);
  for (let i = 0; i < 4; i++) s.createCategory({ name: "Collection " + i });
  const last = s.categories().at(-1);
  await s.capture({ categoryId: last.id, body: "A keepsake" });
  await run(1, "/home");
  const mid = s.bot("home").mid;
  let card = calls.find(
    (c) => c.method === "sendMessage" && c.text.includes("Noggin · Home"),
  );
  for (const label of ["More →", last.name, "Back to home"]) {
    const button = card.reply_markup.inline_keyboard
      .flat()
      .find((b) => b.text.includes(label));
    assert.ok(button, label);
    card = await run(1, "", button.callback_data);
    assert.equal(card.message_id, mid);
    assert.equal(card.method, "editMessageText");
    if (label === last.name) assert.match(card.text, /Collection 3 · 1/);
  }
  assert.equal(calls.filter((c) => c.method === "pinChatMessage").length, 1);
});

test("API supports multipart assignment, clearing a subcategory and undoing a parent delete with media", async (t) => {
  const { api } = await setup(t);
  const parent = (await api(1, "/categories", "POST", { name: "Album" }, 201))
    .category.id;
  const child = (
    await api(
      1,
      "/categories",
      "POST",
      { parentId: parent, name: "Friends" },
      201,
    )
  ).category.id;
  const form = new FormData();
  form.set("file", new Blob([image]), "photo.png");
  form.set("subcategoryId", child);
  const { item } = await api(1, "/items", "POST", form, 201);
  assert.equal(item.categoryId, parent);
  const path = "/items/" + item.id;
  const cleared = await api(1, path, "PATCH", { subcategoryId: null });
  assert.equal(cleared.item.subcategoryId, undefined);
  assert.equal(cleared.item.categoryId, parent);
  await api(1, "/undo/" + cleared.undo, "POST", {});
  const { undo } = await api(1, "/categories/" + parent, "DELETE");
  assert.deepEqual(await api(1, path + "/attachment"), image);
  await api(1, "/undo/" + undo, "POST", {});
  assert.deepEqual(await api(1, path), item);
  assert.deepEqual(await api(1, path + "/attachment"), image);
});

test("Telegram resolves category paths with 'to' inside the name", async (t) => {
  const { service, run } = await harness(t);
  await run(1, "make a category called Places to visit");
  await run(1, "add subcategory Things to do to Places to visit");
  await run(
    1,
    "rename category Places to visit › Things to do to Trips to book",
  );
  const s = service.scoped(1);
  assert.equal(s.categories().at(-1).subcategories[0].name, "Trips to book");
  assert.deepEqual(await s.items(), []);
});
