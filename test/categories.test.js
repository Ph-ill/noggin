import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createService } from "../server/service.js";
import { homeCard } from "../server/bot.js";
import { defaults, inbox } from "../shared/inbox.js";

function config(t, close) {
  const DATA_DIR = mkdtempSync(join(tmpdir(), "noggin-folders-"));
  t.after(() => {
    close?.();
    rmSync(DATA_DIR, { recursive: true });
  });
  return { DATA_DIR };
}
function setup(t, extra = {}) {
  const service = createService({
    ...config(t, () => service.close()),
    ADMIN_TELEGRAM_IDS: "1,2",
    ...extra,
  });
  return [service.scoped(1), service.scoped(2)];
}

test("startup on the original schema preserves both users, docs, FTS and legacy Undo across repeated migration", async (t) => {
  const env = config(t);
  const path = join(env.DATA_DIR, "noggin.sqlite");
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT,status TEXT,settings TEXT);
    CREATE TABLE tokens(hash TEXT PRIMARY KEY,user_id TEXT,type TEXT,expires INTEGER);
    CREATE TABLE items(id TEXT PRIMARY KEY,user_id TEXT,doc TEXT);
    CREATE INDEX owner ON items(user_id);
    CREATE VIRTUAL TABLE search USING fts5(user_id UNINDEXED,id UNINDEXED,content,tokenize='unicode61 remove_diacritics 2');
    CREATE TABLE undos(user_id TEXT,id TEXT PRIMARY KEY,changes TEXT,expires INTEGER);
    CREATE TABLE bot_state(user_id TEXT,key TEXT,data TEXT,PRIMARY KEY(user_id,key));
    CREATE TABLE usage(month TEXT PRIMARY KEY,tokens INTEGER,cost REAL,warned INTEGER);
    INSERT INTO users VALUES ('a','Alex','approved','{"theme":"dark"}'),('b','Sam','approved','{}');
    INSERT INTO bot_state VALUES ('a','home','{"mid":1}');
  `);
  const docs = [
    {
      id: "one",
      kind: "task",
      state: "now",
      minutes: 5,
      title: "Water herbs",
      body: "Water herbs",
      created: 1,
      revision: "v1",
    },
    {
      id: "two",
      kind: "shopping",
      title: "Pears",
      body: "Pears",
      created: 2,
      entries: [{ id: "fruit", text: "Pears", checked: true }],
      revision: "v2",
    },
  ];
  for (const [i, doc] of docs.entries()) {
    const owner = i ? "b" : "a";
    db.prepare("INSERT INTO items VALUES(?,?,?)").run(
      doc.id,
      owner,
      JSON.stringify(doc),
    );
    db.prepare("INSERT INTO search VALUES(?,?,?)").run(owner, doc.id, doc.body);
  }
  db.prepare("INSERT INTO undos VALUES(?,?,?,?)").run(
    "a",
    "undo",
    JSON.stringify([
      { key: "one", after: "v1", prev: { ...docs[0], minutes: 10 } },
    ]),
    Date.now() + 60000,
  );
  db.close();
  for (let pass = 0; pass < 2; pass++) {
    const service = createService(env);
    try {
      const a = service.scoped("a"),
        b = service.scoped("b");
      assert.equal(a.me().settings.theme, "dark");
      assert.equal(a.bot("home").mid, 1);
      assert.deepEqual(a.list("todo"), [{ ...docs[0], categoryId: "task" }]);
      assert.equal((await a.items("herbs"))[0].id, "one");
      assert.equal(b.list("shopping")[0].checked, true);
      assert.deepEqual(b.categories(), defaults);
      if (!pass) a.updateCategory("task", { name: "My tasks" });
      else {
        assert.equal(a.category("task").name, "My tasks");
        const inspect = new DatabaseSync(path);
        assert.deepEqual(
          inspect
            .prepare("SELECT doc FROM items ORDER BY rowid")
            .all()
            .map((r) => r.doc),
          docs.map((doc) => JSON.stringify(doc)),
        );
        inspect.close();
        a.undo("undo");
        assert.equal(a.get("one").minutes, 10);
      }
    } finally {
      service.close();
    }
  }
});

test("categories validate emoji, colours, unique names, credentials, depth, size and immutable types", (t) => {
  const [s] = setup(t);
  for (const invalid of [
    { name: "  " },
    { name: "a".repeat(41) },
    { name: "notes" },
    { emoji: "Q" },
    { emoji: "🎁🎁" },
    { color: "bad" },
    { kind: "unknown" },
    { parentId: "recipe", kind: "note" },
    { description: "q".repeat(161) },
    { name: "pw: pretend" },
    { description: "password: pretend" },
    { position: 50 },
    { builtIn: true },
  ])
    assert.throws(() => s.createCategory({ name: "Folder", ...invalid }));
  assert.throws(() => s.updateCategory("task", { kind: "note" }));
  assert.throws(() => s.deleteCategory("recipe"));
  for (let i = 0; i < 40 - defaults.length; i++)
    s.createCategory({ name: "Group " + i });
  assert.throws(() => s.createCategory({ name: "Extra" }), /40/);
  const first = s.createCategory({
    name: "Weekends",
    emoji: "👩🏽‍🍳",
    parentId: "recipe",
  }).category;
  assert.equal(first.kind, "recipe");
  assert.throws(
    () => s.createCategory({ name: "Third", parentId: first.id }),
    /own subcategories/,
  );
  for (let i = 1; i < 12; i++)
    s.createCategory({ parentId: "recipe", name: "Idea " + i });
  assert.throws(
    () => s.createCategory({ name: "Extra", parentId: "recipe" }),
    /12/,
  );
  s.updateCategory(first.id, { position: 11, archived: true });
  assert.equal(s.category("recipe").subcategories[11].id, first.id);
});

test("moves keep checks within a type, rebuild cross-type, and undo safely across deletes", async (t) => {
  const [s] = setup(t);
  const list = s.createCategory({ name: "Market", kind: "shopping" });
  const parent = list.category.id;
  const sub = s.createCategory({ name: "Bakery", parentId: parent }).category
    .id;
  const { item } = await s.capture({ body: "milk and bread" });
  await s.patch(item.id, { entry: item.entries[0].id });
  const { item: moved } = await s.patch(item.id, { subcategoryId: sub });
  assert.equal(moved.categoryId, parent);
  assert.equal(moved.entries[0].checked, true);
  const cross = await s.patch(item.id, { categoryId: "task" });
  assert.equal(cross.item.state, "now");
  assert.equal(cross.item.entries, undefined);
  assert.equal(s.list("shopping").length, 0);
  s.undo(cross.undo);
  assert.deepEqual(s.get(item.id), moved);
  const other = await s.patch(item.id, { categoryId: "note" });
  const removed = s.deleteCategory(parent);
  assert.throws(() => s.undo(other.undo), { status: 409 });
  s.undo(removed.undo);
  s.undo(other.undo);
  await s.patch(item.id, { archived: true });
  const del = s.deleteCategory(sub);
  assert.equal(s.get(item.id).subcategoryId, undefined);
  assert.equal(s.get(item.id).categoryId, parent);
  s.undo(del.undo);
  const gone = s.deleteCategory(parent);
  assert.equal(s.get(item.id).categoryId, "shopping");
  assert.equal(s.get(item.id).archived, true);
  assert.equal(s.get(item.id).entries[0].checked, true);
  s.undo(gone.undo);
  assert.equal(s.get(item.id).subcategoryId, sub);
  assert.equal(s.category(sub).parentId, parent);
  const later = s.deleteCategory(parent);
  await s.patch(item.id, { pinned: true });
  assert.throws(() => s.undo(later.undo), { status: 409 });
  assert.throws(() => s.category(parent), { status: 404 });
});

test("no-key sorting matches plural names and examples for this user's type and skips hidden branches", async (t) => {
  const [s, b] = setup(t);
  const id = s.createCategory({
    name: "Gift ideas",
    description: "birthday presents",
  }).category.id;
  const sub = s.createCategory({
    parentId: "recipe",
    name: "Dinners",
    description: "soups",
  }).category.id;
  for (const body of ["A GIFT for Sam", "Birthday present", "great gifts"]) {
    assert.equal((await s.capture({ body })).item.categoryId, id);
    assert.equal((await b.capture({ body })).item.categoryId, "note");
  }
  const body =
    "Recipe: Dinner soup\nIngredients: carrot, broth\nSteps: Simmer.";
  const { item } = await s.capture({ body });
  assert.equal(item.subcategoryId, sub);
  assert.deepEqual(item.ingredients, ["carrot", "broth"]);
  s.updateCategory("recipe", { archived: true });
  assert.equal((await s.capture({ body })).item.subcategoryId, undefined);
  s.updateCategory(id, { archived: true });
  assert.equal(
    (await s.capture({ body: "Gift ideas" })).item.categoryId,
    "note",
  );
});

test("AI gets bounded scoped examples, validates exact offered paths and confidence, and never sees credentials", async (t) => {
  const [s, b] = setup(t, { AI_API_KEY: "fixture" });
  const foreign = b.createCategory({ name: "Foreign category" }).category.id;
  const id = s.createCategory({
    name: "Gift ideas",
    description: "birthday presents",
  }).category.id;
  const child = s.createCategory({ parentId: id, name: "Friends" }).category.id;
  const hidden = s.createCategory({ name: "Surprises", archived: true })
    .category.id;
  let response;
  const mock = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      choices: [{ message: { content: JSON.stringify(response) } }],
    }),
  );
  await assert.rejects(s.capture({ body: "password: pretend" }), {
    status: 422,
  });
  assert.throws(
    () => s.updateCategory(id, { description: "password: pretend" }),
    { status: 422 },
  );
  assert.equal(mock.mock.callCount(), 0);
  async function capture(fields) {
    response = { kind: "note", categoryId: id, confidence: 0.9, ...fields };
    return (await s.capture({ body: "Gift for Alex" })).item;
  }
  assert.equal((await capture({ subcategoryId: child })).subcategoryId, child);
  assert.equal(mock.mock.callCount(), 1);
  assert.equal(
    (await capture({ subcategoryId: null, confidence: 0.75 })).categoryId,
    id,
  );
  const prompt = JSON.parse(mock.mock.calls[0].arguments[1].body).messages[0]
    .content;
  for (const part of [id, "Gift ideas", "birthday presents", child, "Friends"])
    assert.ok(prompt.includes(part));
  assert.doesNotMatch(prompt, /Foreign category|Surprises/);
  for (const fields of [
    { categoryId: foreign },
    { categoryId: hidden },
    { categoryId: "invented" },
    { categoryId: "x".repeat(41) },
    { categoryId: [id] },
    { subcategoryId: "invented" },
    { confidence: 0.749 },
    { categoryId: null },
    { confidence: null },
    { confidence: 0.5 },
    { confidence: "very" },
    { confidence: 2 },
    { subcategoryId: 123 },
    { subcategoryId: foreign },
    { categoryId: "note", subcategoryId: child },
    { kind: "task" },
  ]) {
    const x = await capture(fields);
    assert.equal(x.categoryId, x.kind);
    assert.equal(x.subcategoryId, undefined);
  }
  for (let i = 0; i < 26; i++)
    s.createCategory({ name: "More " + i, description: "x".repeat(160) });
  const last = s.createCategory({ name: "Beyond limit" }).category;
  assert.equal((await capture({ categoryId: last.id })).categoryId, "note");
  const bounded = JSON.parse(mock.mock.calls.at(-1).arguments[1].body)
    .messages[0].content;
  assert.doesNotMatch(bounded, /Beyond limit|x{65}/);
  for (const {
    arguments: [, request],
  } of mock.mock.calls)
    assert.doesNotMatch(request.body, /pretend|Foreign category|Surprises/);
  assert.ok(bounded.length < 8000);
});

test("Home shows ordered empty and custom categories with newest previews and child counts", async (t) => {
  const [s] = setup(t);
  const categoryId = s.createCategory({
    name: "Reading",
    emoji: "📚",
    position: 0,
  }).category.id;
  const subcategoryId = s.createCategory({
    name: "Fiction",
    parentId: categoryId,
  }).category.id;
  s.createCategory({
    name: "Hidden sub",
    parentId: categoryId,
    archived: true,
  });
  s.updateCategory("link", { archived: true });
  s.updateCategory("recipe", { name: "Cooking", emoji: "🥗" });
  for (const body of ["Old", "Next", "Latest"])
    await s.capture({ categoryId, subcategoryId, body });
  const items = await s.items();
  items.forEach((x, i) => (x.created = 20 - i));
  const tree = s.categories();
  const [text, buttons] = homeCard(items, null, 0, tree);
  assert.match(
    text,
    /📚 Reading · 3.*Latest.*Next.*↳ Fiction · 3.*Tasks.*🥗 Cooking · 0\n  · nothing yet/s,
  );
  assert.doesNotMatch(text, /Links|Hidden sub|Old/);
  assert.deepEqual(
    buttons.flat().map((b) => b.callback_data.split(":")[1]),
    [...inbox(items, tree).groups.keys()],
  );
});

test("Home fits 40 categories × 12 children with long Unicode previews, paging all buttons", () => {
  const tree = Array.from({ length: 40 }, (_, i) => ({
    id: "parent" + i,
    name: "🌷".repeat(18) + i,
    emoji: "👩🏽‍🍳",
    subcategories: Array.from({ length: 12 }, (_, j) => ({
      id: i + "-" + j,
      name: "🍲".repeat(19) + j,
    })),
  }));
  const items = tree.flatMap((c) =>
    c.subcategories.map((sub, i) => ({
      categoryId: c.id,
      subcategoryId: sub.id,
      title: "🍋".repeat(80),
      created: i,
    })),
  );
  const keys = [];
  for (let page = 0; page < 4; page++) {
    const [text, buttons, { entities }] = homeCard(
      items,
      undefined,
      page,
      tree,
    );
    assert.ok(text.length < 4096 && text.isWellFormed());
    assert.match(text, /12 subcategories/);
    for (const e of entities) assert.ok(e.offset + e.length <= text.length);
    for (const { callback_data: data } of buttons.flat()) {
      assert.ok(Buffer.byteLength(data) <= 64);
      if (!data.startsWith("home::")) keys.push(data.split(":")[1]);
    }
  }
  assert.deepEqual(
    keys,
    tree.map((c) => c.id),
  );
});

test("empty database startup can repeat before the first user or category write", async (t) => {
  const env = config(t);
  const path = join(env.DATA_DIR, "noggin.sqlite");
  new DatabaseSync(path).close();
  for (let pass = 0; pass < 2; pass++) {
    const service = createService(env);
    try {
      assert.deepEqual(service.recipients(), []);
      const db = new DatabaseSync(path, { readOnly: true });
      try {
        assert.deepEqual(db.prepare("SELECT * FROM category_config").all(), []);
      } finally {
        db.close();
      }
      if (pass) {
        service.register("demo", "Demo", true);
        const s = service.scoped("demo");
        assert.deepEqual(s.categories(), defaults);
        assert.deepEqual(await s.items(), []);
        const { category } = s.createCategory({ name: "Reading" });
        assert.equal(
          (await s.capture({ body: "Reading ideas" })).item.categoryId,
          category.id,
        );
      }
    } finally {
      service.close();
    }
  }
});

test("category limits accept boundary values and reject invalid edits atomically", (t) => {
  const [s] = setup(t);
  const { category } = s.createCategory({
    name: "A".repeat(40),
    description: "b".repeat(160),
    emoji: "🏳️‍🌈",
    color: "#aa11FF",
  });
  for (const change of [
    { name: "x".repeat(41) },
    { name: "Notes › More" },
    { name: "a\nb" },
    { name: "  TASKS " },
    { emoji: "1" },
    { emoji: "two" },
    { emoji: "🌼 🌿" },
    { color: "#123" },
    { color: "#123456aa" },
    { color: "#gggggg" },
    { position: -1 },
    { position: 0.5 },
    { parentId: "task" },
    { archived: "false" },
  ]) {
    assert.throws(() => s.updateCategory(category.id, change), { status: 400 });
    assert.deepEqual(s.category(category.id), category);
  }
  const child = s.createCategory({
    parentId: category.id,
    name: "Trips",
  }).category;
  assert.throws(
    () => s.createCategory({ parentId: category.id, name: " trips " }),
    { status: 400 },
  );
  assert.notEqual(
    s.createCategory({ parentId: "note", name: "Trips" }).category.id,
    child.id,
  );
});

test("Home and Inbox groups omit captures under hidden children, with All and search intact", async (t) => {
  const [s] = setup(t);
  const { category: child } = s.createCategory({
    parentId: "note",
    name: "Journal",
  });
  const { item } = await s.capture({
    body: "Quiet morning",
    subcategoryId: child.id,
  });
  const { undo } = s.updateCategory(child.id, { archived: true });
  const items = await s.items();
  const { all, groups } = inbox(items, s.categories());
  assert.equal(all[0].id, item.id);
  assert.deepEqual(groups.get("note"), []);
  assert.equal((await s.items("morning"))[0].id, item.id);
  const home = () => homeCard(items, undefined, 0, s.categories())[0];
  assert.doesNotMatch(home(), /Journal|Quiet morning/);
  assert.doesNotMatch(
    homeCard(items, "note", 0, s.categories())[0],
    /Notes · 1/,
  );
  s.undo(undo);
  assert.match(home(), /Notes · 1.*Quiet morning.*Journal · 1/s);
});

test("AI folder data stays bounded even with escaped examples and multibyte child names", async (t) => {
  const [s] = setup(t, { AI_API_KEY: "fixture" });
  const { category: parent } = s.createCategory({ name: "🎁".repeat(20) });
  const ids = [];
  for (let i = 0; i < 12; i++) {
    const { category } = s.createCategory({
      parentId: parent.id,
      name: "🏡".repeat(19) + i,
      description: "a" + "\u0001".repeat(159),
    });
    ids.push(category.id);
  }
  const mock = t.mock.method(globalThis, "fetch", async () => {
    const choice = {
      kind: "note",
      categoryId: parent.id,
      subcategoryId: ids.at(-1),
      confidence: 1,
    };
    return Response.json({
      choices: [{ message: { content: JSON.stringify(choice) } }],
    });
  });
  const { item } = await s.capture({ body: "A thought" });
  assert.equal(mock.mock.callCount(), 1);
  const system = JSON.parse(mock.mock.calls[0].arguments[1].body).messages[0]
    .content;
  assert.ok(Buffer.byteLength(system) < 8000);
  assert.ok(system.includes(ids[0]));
  assert.ok(!system.includes(ids.at(-1)));
  assert.equal(item.categoryId, "note");
  assert.equal(item.subcategoryId, undefined);
});

test("in-flight classification falls back if a chosen folder disappears", async (t) => {
  const [s] = setup(t, { AI_API_KEY: "fixture" });
  const { category } = s.createCategory({ name: "Letters" });
  const response = Promise.withResolvers();
  const mock = t.mock.method(globalThis, "fetch", () => response.promise);
  const pending = s.capture({ body: "A letter from home" });
  assert.equal(mock.mock.callCount(), 1);
  s.deleteCategory(category.id);
  response.resolve(
    Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              kind: "note",
              categoryId: category.id,
              confidence: 0.98,
            }),
          },
        },
      ],
    }),
  );
  assert.equal((await pending).item.categoryId, "note");
});

test("local matching handles common plural endings without matching substrings", async (t) => {
  const [s] = setup(t);
  const { category } = s.createCategory({
    name: "Boxes",
    description: "dishes and berries",
  });
  for (const body of ["a red box", "berry patch", "my dish"])
    assert.equal((await s.capture({ body })).item.categoryId, category.id);
  assert.equal(
    (await s.capture({ body: "Dishwasher manual" })).item.categoryId,
    "note",
  );
});

test("local sorting favours a matching child without guessing a child from the parent alone", async (t) => {
  const [s] = setup(t);
  const { category } = s.createCategory({ name: "Gift ideas" });
  const { category: child } = s.createCategory({
    parentId: category.id,
    name: "Birthdays",
  });
  const { item } = await s.capture({ body: "A birthday gift for Sam" });
  assert.equal(item.categoryId, category.id);
  assert.equal(item.subcategoryId, child.id);
  const { item: general } = await s.capture({ body: "Gift for Sam" });
  assert.equal(general.categoryId, category.id);
  assert.equal(general.subcategoryId, undefined);
});

test("artifact locations preserve widgets and scope Inbox, Home and filters to the owner", async (t) => {
  const [s, other] = setup(t);
  const { category: parent } = s.createCategory({
    name: "Trips",
    kind: "artifact",
  });
  const { category: child } = s.createCategory({
    name: "Beach",
    parentId: parent.id,
  });
  const draft = {
    type: "checklist",
    title: "Packing",
    items: "Towels",
    subcategoryId: child.id,
  };
  await assert.rejects(other.createArtifact(draft), { status: 404 });
  const { item } = await s.createArtifact(draft);
  assert.equal(item.categoryId, parent.id);
  const { item: checked } = await s.mutateArtifact(item.id, {
    op: "tick",
    index: 0,
  });
  const tree = s.categories();
  const items = await s.items();
  assert.deepEqual(inbox(items, tree).groups.get(parent.id), [checked]);
  assert.match(
    homeCard(items, null, 0, tree)[0],
    /Trips · 1.*Packing.*Beach · 1/s,
  );
  assert.deepEqual(await s.items("", "artifact", { subcategoryId: child.id }), [
    checked,
  ]);
  await assert.rejects(s.patch(item.id, { categoryId: "note" }));
  const note = await s.capture({ body: "Memo", kind: "note" });
  await assert.rejects(s.patch(note.item.id, { categoryId: parent.id }));
  const moved = await s.patch(item.id, { categoryId: "artifact" });
  assert.deepEqual(moved.item.artifact, checked.artifact);
  assert.equal(moved.item.subcategoryId, undefined);
  s.undo(moved.undo);
  assert.equal(s.get(item.id).subcategoryId, child.id);
});
