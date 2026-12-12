import { z } from "zod";
import { dayMs } from "../shared/archive.js";

export function eligible(item, age, now, pinned) {
  if (
    item.archived ||
    item.pinned ||
    now - (item.updatedAt ?? item.created) <= age * dayMs ||
    (item.kind === "task" && item.state !== "done") ||
    item.entries?.some((entry) => !entry.checked)
  )
    return false;
  const widget = item.artifact;
  if (!widget) return true;
  return !(
    (widget.type === "routine" && item.progress.started_at != null) ||
    widget.sections?.some((section) =>
      section.items.some((entry) => !entry.done),
    ) ||
    pinned(item.id)
  );
}

export const restoreSchema = z.discriminatedUnion("scope", [
  z.strictObject({ scope: z.literal(["all", "auto"]) }),
  z.strictObject({
    scope: z.literal("batch"),
    batchId: z.string().regex(/^[\w-]{12}$/),
  }),
]);

// Used by PATCH, Clear ticked, sweeps and Undo. Keep the original timestamp
// when Undo puts an item back into the archive.
export function recordActivity(item, previous, now, batchId, undoId) {
  if (
    previous &&
    !batchId &&
    (!undoId || (previous.archived && !item.archived))
  )
    item.updatedAt = now;
  if (!item.archived) {
    delete item.archivedAt;
    delete item.archivedBy;
    delete item.archiveBatch;
  } else if (!undoId && !previous?.archived) {
    item.archivedAt = now;
    item.archivedBy = batchId ? "auto" : "manual";
    if (batchId) item.archiveBatch = batchId;
  }
}
