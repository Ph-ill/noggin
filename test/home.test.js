import test from "node:test";
import assert from "node:assert/strict";
import { homeCard } from "../server/bot.js";
import { kinds } from "../server/parse.js";
import { categories, inbox } from "../shared/inbox.js";

test("Inbox and Home use capture time for both categories and items", () => {
  const items = [
    { title: "Oldest", kind: "note", created: 1, pinned: true },
    { title: "Hidden", kind: "task", created: 5, archived: true },
    { title: "Supper", kind: "recipe", created: 3 },
    { title: "Newest", kind: "note", created: 4 },
    { title: "Second note", kind: "note", created: 2 },
  ];
  const { all, groups } = inbox(items);
  assert.deepEqual(
    all.map((x) => x.created),
    [4, 3, 2, 1],
  );
  assert.deepEqual([...groups.keys()], ["note", "recipe"]);
  assert.deepEqual(
    groups.get("note").map((x) => x.created),
    [4, 2, 1],
  );
  const [text, rows] = homeCard(items);
  assert.match(
    text,
    /📝 Notes · 3.*Newest.*Second note.*🍝 Recipes · 1.*Supper/s,
  );
  assert.doesNotMatch(text, /Oldest|Hidden|Tasks/);
  assert.deepEqual(
    rows.flat().map((b) => b.text),
    ["📝 Notes", "🍝 Recipes"],
  );
  assert.deepEqual(homeCard([])[1], []);
});

test("all kinds fit with two long Unicode previews each and valid heading offsets", () => {
  assert.deepEqual(Object.keys(categories).sort(), [...kinds].sort());
  const items = kinds.flatMap((kind) =>
    [1, 2, 3, 4].map((created) => ({
      kind,
      created,
      title: "Long\n" + "🍋".repeat(1000),
    })),
  );
  const [text, rows, { entities }] = homeCard(items);
  assert.ok(text.length < 3000);
  assert.ok(text.isWellFormed());
  assert.equal(text.match(/Long 🍋+…/gu).length, 2 * kinds.length);
  assert.equal(rows.flat().length, kinds.length);
  const headings = entities.map(({ offset, length }) =>
    text.slice(offset, offset + length),
  );
  for (const [name, icon] of Object.values(categories))
    assert.ok(headings.includes(icon + " " + name + " · 4"));
});
