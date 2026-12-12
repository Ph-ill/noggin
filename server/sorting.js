import { sensitive } from "./parse.js";

// Candidate rows are data, never instructions. A child always names its parent.
export function candidates(tree) {
  const rows = [];
  for (const parent of tree) {
    if (parent.archived) continue;
    const { kind, id: categoryId, name } = parent;
    for (const c of [parent, ...parent.subcategories]) {
      if (c.archived || (c.builtIn && !c.description)) continue;
      if (sensitive(name + " " + c.name + " " + c.description)) continue;
      rows.push({
        kind,
        categoryId,
        name,
        ...(c.parentId && { subcategoryId: c.id, subcategory: c.name }),
        ...(c.description && { examples: c.description }),
      });
    }
  }
  return rows;
}

// Bound the actual JSON as well as the row count. Escaping, long parent
// names repeated on child rows and multi-byte text all count toward the cap.
export function promptRows(rows) {
  const offered = [];
  let bytes = 2; // brackets
  for (const row of rows.slice(0, 24)) {
    const entry = {
      ...row,
      examples: row.examples?.slice(0, 64).toWellFormed(),
    };
    bytes +=
      Buffer.byteLength(JSON.stringify(entry)) + (offered.length ? 1 : 0);
    if (bytes > 4096) break;
    offered.push(entry);
  }
  return offered;
}

function words(text) {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    .filter(
      (w) =>
        w.length > 2 &&
        !/^(the|and|for|with|from|this|that|are|ideas?)$/.test(w),
    )
    .map((w) =>
      w
        .replace(/ies$/, "y")
        .replace(/(ss|sh|ch|x|z)es$/, "$1")
        .replace(/([^s])s$/, "$1"),
    );
}

export function localMatch(rows, text, kind) {
  const tokens = new Set(words(text));
  let best,
    max = 0;
  for (const row of rows) {
    if (row.kind !== kind) continue;
    const matches = new Set(
      words((row.subcategory ?? row.name) + " " + (row.examples || "")).filter(
        (w) => tokens.has(w),
      ),
    );
    // "Birthday gift" can match both Gifts and Gifts › Birthdays. Only
    // credit the parent name after the child itself has matched.
    if (!matches.size) continue;
    if (row.subcategoryId)
      for (const word of words(row.name))
        if (tokens.has(word)) matches.add(word);
    const score = matches.size;
    if (score > max) {
      max = score;
      best = row;
    }
  }
  return best;
}

export function modelMatch(rows, ai) {
  if (!(ai.confidence >= 0.75)) return;
  return rows.find(
    (row) =>
      row.kind === ai.kind &&
      row.categoryId === ai.categoryId &&
      row.subcategoryId === (ai.subcategoryId ?? undefined),
  );
}
