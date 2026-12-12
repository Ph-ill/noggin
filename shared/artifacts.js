export const artifactTypes = {
  checklist: "Checklist",
  tracker: "Tracker",
  table: "Comparison",
  routine: "Routine",
  packing: "Packing list",
  card: "Note card",
  poll: "Poll",
};

export function remaining(step, progress, now = Date.now()) {
  const running =
    progress.started_at == null ? 0 : Math.max(0, now - progress.started_at);
  return Math.max(
    0,
    Math.ceil(
      ((step?.seconds || 0) * 1000 - progress.elapsed - running) / 1000,
    ),
  );
}
export function clock(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return (
    (hours ? hours + ":" + pad(minutes) : minutes) + ":" + pad(seconds % 60)
  );
}
export const listText = (item) =>
  item.text + (item.qty ? " × " + item.qty : "");
export const counterText = (c) =>
  c.count + (c.target ? " / " + c.target : "") + (c.unit ? " " + c.unit : "");

export function summary(a, progress) {
  switch (a.type) {
    case "checklist":
    case "packing": {
      const items = a.sections.flatMap((s) => s.items);
      return (
        items.filter((i) => i.done).length + " of " + items.length + " ticked"
      );
    }
    case "tracker":
      return (
        a.counters[0].label +
        " " +
        counterText(a.counters[0]) +
        (a.counters.length > 1
          ? " · +" + (a.counters.length - 1) + " more"
          : "")
      );
    case "table":
      return progress.pick == null
        ? a.rows.length + " choices"
        : "★ " + a.rows[progress.pick][0];
    case "routine":
      return progress.current === a.steps.length
        ? "All done"
        : "Step " + (progress.current + 1) + " of " + a.steps.length;
    case "card":
      return a.fields.map((f) => f.label).join(" · ");
    case "poll":
      return progress.vote == null
        ? a.options.length + " options"
        : a.options[progress.vote];
  }
}
