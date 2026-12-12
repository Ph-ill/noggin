import { canMove, categories, palette } from "../shared/inbox.js";
import { ensure } from "./service.js";

const button = (text, ...parts) => ({ text, callback_data: parts.join(":") });
const label = (c) => c.emoji + " " + c.name;
const view = (c) =>
  button((c.archived ? "Hidden · " : "") + label(c), "cat", c.id);
const back = (id) => button("← Back", "cat", id);
const undo = (token) => (token ? [[button("↶ Undo", "undo", token)]] : []);
const colors = [
  "🟣 Violet",
  "🟢 Mint",
  "🟡 Honey",
  "🔵 Blue",
  "🟠 Peach",
  "🔴 Rose",
];
const pairs = (buttons) =>
  Array.from({ length: Math.ceil(buttons.length / 2) }, (_, i) =>
    buttons.slice(i * 2, i * 2 + 2),
  );

function named(tree, path) {
  const parts = path.split(/\s*[>›]\s*/);
  if (parts.length > 2) return;
  const match = (list, text) =>
    list.find((c) => c.name.toLowerCase() === text.trim().toLowerCase());
  const parent = match(tree, parts[0]);
  return parts.length === 1
    ? parent
    : parent && match(parent.subcategories, parts[1]);
}

function newFolder(text, parentId, kind) {
  const emoji = text.match(/\p{RGI_Emoji}$/v)?.[0];
  return {
    name: emoji ? text.slice(0, -emoji.length) : text,
    parentId,
    kind,
    emoji,
  };
}

function manager(s, key, token) {
  if (!key)
    return [
      "🌱 Your categories\nTap one to make it yours.",
      [
        ...pairs(s.categories().map(view)),
        [button("＋ Add category", "catNew")],
        ...undo(token),
      ],
    ];
  const c = s.category(key);
  const siblings = c.parentId
    ? s.category(c.parentId).subcategories
    : s.categories();
  const index = siblings.findIndex((x) => x.id === key);
  const moves = [];
  if (index) moves.push(button("↑ Move up", "catUp", key));
  if (index < siblings.length - 1)
    moves.push(button("↓ Move down", "catDown", key));
  const rows = [
    [
      button("Rename", "catAsk", key, "name"),
      button("Emoji", "catAsk", key, "emoji"),
    ],
    [
      button("Colour", "catColor", key),
      button("Examples", "catAsk", key, "description"),
    ],
  ];
  if (moves.length) rows.push(moves);
  if (!c.parentId)
    rows.push(...pairs(c.subcategories.map(view)), [
      button("＋ Add subcategory", "catAsk", key, "child"),
    ]);
  rows.push(
    [
      button(c.archived ? "Restore" : "Hide", "catHide", key),
      ...(c.builtIn ? [] : [button("Delete", "catDelete", key)]),
    ],
    [back(c.parentId)],
    ...undo(token),
  );
  return [
    label(c) +
      (c.name === categories[c.kind][0] ? "" : " · " + categories[c.kind][0]) +
      (c.builtIn ? "\nBuilt-in · can hide" : "") +
      (c.archived ? "\nHidden" : "") +
      "\n" +
      (colors[palette.indexOf(c.color)] || c.color) +
      (c.description ? "\n" + c.description : ""),
    rows,
  ];
}

function confirm(s, key) {
  const c = s.category(key);
  ensure(!c.builtIn, "You can hide this built-in category instead.");
  const target = s.category(c.parentId || c.kind);
  return [
    "Delete “" +
      c.name +
      "”" +
      (c.subcategories?.length ? " and its subcategories" : "") +
      "? I’ll keep everything in " +
      label(target) +
      ".",
    [[button("Cancel", "cat", key), button("Yes, delete", "catRemove", key)]],
  ];
}

function picker(s, key, parentId) {
  const item = s.get(key);
  const rows = [];
  if (parentId) {
    const parent = s.category(parentId);
    ensure(!parent.archived && !parent.parentId && canMove(item, parent));
    rows.push(
      [button(label(parent) + " only", "place", key, parentId)],
      ...pairs(
        parent.subcategories
          .filter((c) => !c.archived)
          .map((c) => button(label(c), "place", key, parentId, c.id)),
      ),
      [button("← Categories", "move", key)],
    );
  } else {
    rows.push(
      ...pairs(
        s
          .categories()
          .filter((c) => !c.archived && canMove(item, c))
          .map((c) =>
            c.subcategories.some((x) => !x.archived)
              ? button(label(c) + " ›", "move", key, c.id)
              : button(label(c), "place", key, c.id),
          ),
      ),
      [button("Cancel", "open", key)],
    );
  }
  return [
    item.artifact
      ? "Where should this artifact go?"
      : "Where should this go?\nChanging type rebuilds details from the text. You can undo the move.",
    rows,
  ];
}

export async function categoryChat({
  s,
  action,
  a,
  b,
  c,
  cmd,
  arg,
  raw,
  prompt,
  mid,
  ask,
  reply,
  detail,
  edit,
  replying,
}) {
  const show = async (...card) => {
    if (prompt?.manager) await edit(prompt.manager, ...card);
    else await reply(...card);
    return true;
  };
  const saved = (result) =>
    show(...manager(s, result.category.id, result.undo));
  async function move(key, categoryId, subcategoryId) {
    ensure(key, "Reply to a saved item to move it.");
    const result = await s.patch(key, { categoryId, subcategoryId });
    if (result.item.artifact)
      return show(
        "Moved to " + label(s.category(subcategoryId || categoryId)) + ".",
      );
    await detail(result.item, result.undo, "Moved");
    return true;
  }
  if (action === "move") return show(...picker(s, a, b));
  if (action === "place") return move(a, b, c);
  if (action === "cat" || cmd === "categories") return show(...manager(s, a));
  if (action === "catNew" || (cmd === "newcategory" && !arg))
    return show("What kind of things will go here?", [
      ...pairs(
        Object.entries(categories).map(([kind, [name, emoji]]) =>
          button(emoji + " " + name, "catAsk", kind, "new"),
        ),
      ),
      [back()],
    ]);
  if (action === "catAsk") {
    s.category(a);
    const message = {
      new: "What should we call it? You can add an emoji at the end.",
      child: "What should we call the subcategory?",
      name: "Reply with a new name.",
      emoji: "Reply with one emoji.",
      description: "What goes here? Reply with a few examples, or – to clear.",
    }[b];
    ensure(typeof message === "string");
    await ask(message, { manager: mid, field: b, category: a });
    return true;
  }
  if (prompt?.manager && raw) {
    const { category: key, field } = prompt;
    if (field === "new")
      return saved(s.createCategory(newFolder(raw, undefined, key)));
    if (field === "child") return saved(s.createCategory(newFolder(raw, key)));
    return saved(
      s.updateCategory(key, {
        [field]: field === "description" && raw === "–" ? "" : raw,
      }),
    );
  }
  if (action === "catColor") {
    s.category(a);
    if (b !== undefined) {
      ensure(palette[+b]);
      return saved(s.updateCategory(a, { color: palette[+b] }));
    }
    return show("Pick a colour", [
      ...pairs(colors.map((name, i) => button(name, "catColor", a, i))),
      [back(a)],
    ]);
  }
  if (action === "catHide")
    return saved(s.updateCategory(a, { archived: !s.category(a).archived }));
  if (action === "catUp" || action === "catDown") {
    const parent = s.category(a).parentId;
    const siblings = parent ? s.category(parent).subcategories : s.categories();
    const position =
      siblings.findIndex((x) => x.id === a) + (action === "catUp" ? -1 : 1);
    return saved(s.updateCategory(a, { position }));
  }
  if (action === "catDelete") return show(...confirm(s, a));
  if (action === "catRemove") {
    const parent = s.category(a).parentId;
    return show(...manager(s, parent, s.deleteCategory(a).undo));
  }
  if (action || (prompt && !prompt.key && !prompt.artifact)) return false;

  // Give an explicit move precedence over the bot's reply-to-edit shortcut.
  const target = cmd === "move" ? arg : raw.match(/^move this to (.+)$/i)?.[1];
  if (target !== undefined) {
    const key = replying
      ? prompt?.key || prompt?.artifact || s.bot("original" + replying)
      : s.bot("lastItem");
    if (!target) {
      ensure(key, "Reply to a saved item to move it.");
      return show(...picker(s, key));
    }
    const dest = named(s.categories(), target);
    if (!dest && !cmd && !replying) return false;
    ensure(dest, "I couldn’t find that category. Try /categories.");
    return move(
      key,
      dest.parentId || dest.id,
      dest.parentId ? dest.id : undefined,
    );
  }
  if (prompt?.key || prompt?.artifact) return false;
  if (/^what categories do i have\??$/i.test(raw)) return show(...manager(s));
  // A plain "new category …" can be the start of a note. Require an
  // explicit naming phrase or the emoji shorthand for that form.
  const add =
    cmd === "newcategory"
      ? arg
      : (raw.match(/^(?:make a category|new category) called (.+)$/i)?.[1] ??
        raw.match(/^new category (.+ \p{RGI_Emoji})$/iv)?.[1]);
  if (add) return saved(s.createCategory(newFolder(add)));
  const change = raw.match(/^(add subcategory|rename category) (.+)$/i);
  if (change) {
    // Names such as “Places to visit” can contain the separator themselves.
    const adding = /^add/i.test(change[1]);
    const tree = s.categories();
    const phrase = change[2];
    const splits = [...phrase.matchAll(/ to /gi)];
    if (!adding) splits.reverse();
    for (const { index } of splits) {
      const left = phrase.slice(0, index);
      const right = phrase.slice(index + 4);
      const dest = named(tree, adding ? right : left);
      if (!dest) continue;
      return saved(
        adding
          ? s.createCategory(newFolder(left, dest.id))
          : s.updateCategory(dest.id, { name: right }),
      );
    }
    return false;
  }
  const remove = raw.match(/^delete category (.+)$/i);
  const hide = raw.match(/^(hide|restore) (?:category )?(.+)$/i);
  if (!remove && !hide) return false;
  const dest = named(s.categories(), remove?.[1] || hide[2]);
  if (!dest) return false;
  if (remove) return show(...confirm(s, dest.id));
  return saved(
    s.updateCategory(dest.id, { archived: /^hide$/i.test(hide[1]) }),
  );
}
