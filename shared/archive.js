export const archiveAges = ["never", 1, 3, 7, 14, 28];
export const dayMs = 86400000;
export const archiveHint =
  "Unfinished tasks, unticked shopping and pinned things are never archived.";
export const ageLabel = (age) =>
  age === "never" ? "Never" : age + (age === 1 ? " day" : " days");
export const sweepNotice = (count) =>
  "Archived " + count + (count === 1 ? " older item." : " older items.");

export function archiveNote(item, now = Date.now()) {
  const label = item.archivedBy === "auto" ? "Auto-archived" : "Archived";
  if (item.archivedAt == null) return label;
  const days = Math.floor((now - item.archivedAt) / dayMs);
  return label + (days < 1 ? " today" : " " + ageLabel(days) + " ago");
}

export function archivedItems(items) {
  return items
    .filter((x) => x.archived)
    .sort(
      (a, b) =>
        (b.archivedAt ?? 0) - (a.archivedAt ?? 0) || b.created - a.created,
    );
}
