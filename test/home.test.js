import test from "node:test";
import assert from "node:assert/strict";
import { homeCard } from "../server/bot.js";
import { kinds } from "../server/parse.js";
import { categories, inbox } from "../shared/inbox.js";

const order = [
  "task",
  "shopping",
  "note",
  "link",
  "recipe",
  "contact",
  "heard",
  "video",
  "ai_snippet",
  "artifact",
];
const labels = order.map((key) => {
  const [name, icon] = categories[key];
  return icon + " " + name;
});

test("empty Inbox and Home keep every category, zero count and button", () => {
  assert.deepEqual([...order].sort(), [...kinds].sort());
  assert.deepEqual([...inbox([]).groups.keys()], order);
  const [text, rows] = homeCard([]);
  assert.deepEqual(
    text.split("\n\n").slice(-order.length),
    labels.map((label) => label + " · 0\n  · nothing yet"),
  );
  assert.deepEqual(
    rows.flat(),
    order.map((key, i) => ({
      text: labels[i],
      callback_data: "home:" + key + ":0",
    })),
  );
});

test("Inbox and Home keep categories fixed and previews newest first", () => {
  const items = [
    { title: "Oldest", kind: "note", created: 1, pinned: true },
    { title: "Hidden", kind: "task", created: 6, archived: true },
    { title: "Supper", kind: "recipe", created: 5 },
    { title: "Newest", kind: "note", created: 4 },
    { title: "Second note", kind: "note", created: 2 },
  ];
  const { all, groups } = inbox(items);
  assert.deepEqual(
    all.map((x) => x.created),
    [5, 4, 2, 1],
  );
  assert.deepEqual([...groups.keys()], order);
  assert.deepEqual(
    groups.get("note").map((x) => x.created),
    [4, 2, 1],
  );
  const [text, rows] = homeCard(items);
  assert.match(text, /✅ Tasks · 0\n  · nothing yet/);
  assert.match(
    text,
    /📝 Notes · 3.*Newest.*Second note.*🍝 Recipes · 1.*Supper/s,
  );
  assert.doesNotMatch(text, /Oldest|Hidden/);
  assert.equal(text.match(/· nothing yet/g).length, order.length - 2);
  assert.deepEqual(
    rows.flat().map((b) => b.text),
    labels,
  );
});

test("Home stays under 4096 with many long Unicode titles in every category", () => {
  const items = kinds.flatMap((kind) =>
    Array.from({ length: 1000 }, (_, created) => ({
      kind,
      created,
      title: "Long\n" + "🍋".repeat(1000),
    })),
  );
  const [text, rows, { entities }] = homeCard(items);
  assert.ok(text.length < 4096);
  assert.ok(text.isWellFormed());
  assert.equal(text.match(/Long 🍋+…/gu).length, 2 * kinds.length);
  assert.deepEqual(
    rows.flat().map((b) => b.text),
    labels,
  );
  const headings = entities.map(({ offset, length }) =>
    text.slice(offset, offset + length),
  );
  assert.deepEqual(
    headings.slice(1),
    labels.map((label) => label + " · 1000"),
  );
});
