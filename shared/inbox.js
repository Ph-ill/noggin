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
};

export function inbox(items) {
  const all = items
    .filter((x) => !x.archived)
    .sort((a, b) => b.created - a.created);
  const groups = new Map(Object.keys(categories).map((key) => [key, []]));
  for (const x of all) groups.get(x.kind).push(x);
  return { all, groups };
}
