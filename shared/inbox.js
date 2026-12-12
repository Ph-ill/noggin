// Display order for Telegram Home and the web Inbox filters.
export const categories = {
  task: ["Tasks", "✅"],
  shopping: ["Shopping", "🛒"],
  note: ["Notes", "📝"],
  link: ["Links", "🔗"],
  recipe: ["Recipes", "🍝"],
  contact: ["Contacts", "📞"],
  heard: ["Heard", "👂"],
  video: ["Videos", "🎬"],
  ai_snippet: ["AI bits", "🤖"],
  artifact: ["Artifacts", "🧩"],
};

export const palette = [
  "#9671dc",
  "#419d83",
  "#d69a32",
  "#548dd4",
  "#e57f51",
  "#d26390",
];
export const defaults = Object.entries(categories).map(
  ([kind, [name, emoji]], i) => ({
    id: kind,
    kind,
    name,
    emoji,
    color: palette[[0, 1, 2, 3, 4, 1, 3, 5, 0, 1][i]],
    builtIn: true,
    archived: false,
    description: "",
    subcategories: [],
  }),
);

// A type change rebuilds an ordinary capture from text. Widgets need their own schema.
export function canMove(item, category) {
  return (item.kind === "artifact") === (category.kind === "artifact");
}

export function locationOf(tree, item) {
  const parent = tree.find((c) => c.id === (item.categoryId ?? item.kind));
  const child = parent?.subcategories.find((c) => c.id === item.subcategoryId);
  return {
    parent,
    child,
    category: child || parent,
    path: parent && [parent.name, child?.name].filter(Boolean).join(" › "),
  };
}

export function inbox(items, tree = defaults) {
  const all = items
    .filter((x) => !x.archived)
    .sort((a, b) => b.created - a.created);
  // Hidden branches stay accessible in All and Find, including their items.
  const groups = new Map();
  const hidden = new Set();
  for (const c of tree) {
    if (c.archived) continue;
    groups.set(c.id, []);
    for (const child of c.subcategories)
      if (child.archived) hidden.add(child.id);
  }
  for (const x of all)
    if (!hidden.has(x.subcategoryId))
      groups.get(x.categoryId ?? x.kind)?.push(x);
  return { all, groups };
}
