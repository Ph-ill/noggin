import test from "node:test";
import assert from "node:assert/strict";
import { classify, parseQuery, sensitive } from "../server/parse.js";
import { publicAddress } from "../server/providers.js";
import { nudgeSlot } from "../server/bot.js";
test("local classification covers all kinds", () => {
  for (const [body, kind] of Object.entries({
    "Mum said the boiler guy comes Tuesday": "heard",
    "https://example.com": "link",
    "www.youtube.com/watch?v=x": "video",
    "https://instagram.com/reel/abc": "video",
    "Sam (555) 230-4500": "contact",
    "Pat pat@example.org": "contact",
    "Call the dentist": "task",
    "Here’s a draft for you:": "ai_snippet",
    "A small thought": "note",
    "buy tea": "shopping",
    Milk: "shopping",
    "Cake\n2 eggs\n1 cup sugar\nMix everything": "recipe",
  }))
    assert.equal(classify(body).kind, kind, body);
  assert.deepEqual(classify("milk, eggs and bread").entries, [
    "milk",
    "eggs",
    "bread",
  ]);
  const r = classify(
    "Pasta\nIngredients:\n100g pasta\nSalt\nSteps:\n1. Cook.\n2. Eat.",
  );
  assert.deepEqual(r.ingredients, ["100g pasta", "Salt"]);
  assert.deepEqual(r.steps, ["Cook.", "Eat."]);
  assert.equal(classify("Write report 30 min").minutes, 30);
});
test("credentials and ordinary reminders", () => {
  for (const x of [
    "password: other",
    "pw 321",
    "pin is 3162",
    "password=h",
    "login for Gym is hello",
    "API_KEY: anything",
    "sk-" + "a".repeat(30),
    "sam@example.com W8v!2xY0",
    "username: sam K3aGTqn764",
    "token: abc",
  ])
    assert.equal(sensitive(x), true, x);
  for (const x of [
    "password reset email from bank",
    "buy milk",
    "Pin the map",
    "Call Sam 555-123-4567",
    "Set up password manager",
    "New recipes",
  ])
    assert.equal(sensitive(x), false, x);
});
test("plain language queries", () => {
  for (const [input, kind, q, period] of [
    ["Sam’s number", "contact", "sam"],
    ["that pasta recipe", "recipe", "pasta"],
    ["links from this week", "link", "", "this week"],
    ["what's on my shopping list", "shopping", ""],
    ["notes from last month", "note", "", "last month"],
  ])
    assert.deepEqual(parseQuery(input), { kind, q, period });
});
test("reject non-public IP ranges including mapped IPv4", () => {
  for (const ip of [
    "::1",
    "::ffff:127.0.0.1",
    "10.0.0.2",
    "192.168.1.1",
    "169.254.169.254",
    "fc00::1",
    "127.0.0.1",
    "100.64.0.1",
    "0.0.0.0",
  ])
    assert.equal(publicAddress(ip), false, ip);
  assert.ok(publicAddress("8.8.8.8"));
});
test("nudges respect local quiet hours and chosen frequency", () => {
  const settings = {
    quietStart: "21:00",
    quietEnd: "08:00",
    timezone: "America/Chicago",
    nudges: 3,
  };
  const slots = Array.from({ length: 1440 }, (_, i) =>
    nudgeSlot(settings, new Date(Date.UTC(2025, 1, 1, 6, i))),
  );
  assert.equal(slots.filter((x) => x?.due).length, 3);
  assert.equal(slots[0], null);
  assert.equal(slots.at(-1), null);
});
