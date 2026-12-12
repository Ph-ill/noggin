export const categories = {
  task: ["Tasks", "✅"],
  shopping: ["Shopping", "🛒"],
  link: ["Links", "🔗"],
  note: ["Notes", "📝"],
  recipe: ["Recipes", "🍝"],
  contact: ["Contacts", "📞"],
  heard: ["Heard", "👂"],
  video: ["Videos", "🎬"],
  ai_snippet: ["AI bits", "🤖"],
};

// First occurrence puts the category with the latest capture first, too.
export function inbox(items) {
  const all = items
    .filter((x) => !x.archived)
    .sort((a, b) => b.created - a.created);
  const groups = new Map();
  for (const x of all) {
    if (!groups.has(x.kind)) groups.set(x.kind, []);
    groups.get(x.kind).push(x);
  }
  return { all, groups };
}
