import { randomInt } from "node:crypto";
import { z } from "zod";
import {
  artifactTypes,
  summary,
  listText,
  counterText,
  clock,
} from "../shared/artifacts.js";

const plain = (s) =>
  s
    .toWellFormed()
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, "")
    .trim();
const text = (max, min = 1) => z.string().max(max).overwrite(plain).min(min);
const title = text(100),
  label = text(60),
  line = text(160);
const integer = (max, min = 0) => z.int().min(min).max(max);
const item = { text: line, done: z.boolean() };
const list = (type, fields) =>
  z
    .strictObject({
      type: z.literal(type),
      title,
      sections: z
        .array(
          z.strictObject({
            title: label.optional(),
            items: z.array(z.strictObject(fields)).max(60),
          }),
        )
        .min(1)
        .max(12),
    })
    .refine((a) => a.sections.reduce((n, s) => n + s.items.length, 0) <= 60);
const counter = {
  label,
  count: integer(999999),
  target: integer(999999, 1).optional(),
  unit: text(24).optional(),
};
const seconds = integer(86400, 1).optional();
const value = text(500, 0);
export const artifactSchema = z.discriminatedUnion("type", [
  list("checklist", item),
  list("packing", { ...item, qty: integer(999, 1).optional() }),
  z.strictObject({
    type: z.literal("tracker"),
    title,
    counters: z.array(z.strictObject(counter)).min(1).max(12),
  }),
  z
    .strictObject({
      type: z.literal("table"),
      title,
      columns: z.array(label).min(1).max(12),
      rows: z
        .array(z.array(text(100)).min(1).max(12))
        .min(1)
        .max(16),
    })
    .refine((a) => a.rows.every((r) => r.length === a.columns.length)),
  z.strictObject({
    type: z.literal("routine"),
    title,
    steps: z
      .array(z.strictObject({ text: line, seconds }))
      .min(1)
      .max(30),
  }),
  z.strictObject({
    type: z.literal("card"),
    title,
    fields: z.array(z.strictObject({ label, value })).min(1).max(12),
  }),
  z.strictObject({
    type: z.literal("poll"),
    title,
    options: z.array(line).min(2).max(12),
  }),
]);

const index = integer(59);
const op = (name, fields = {}) =>
  z.strictObject({ op: z.literal(name), ...fields });
const edits = [
  op("rename", { title }),
  op("add_section", { title: label }),
  op("add_item", {
    text: line,
    section: integer(11).optional(),
    seconds,
    qty: integer(999, 1).optional(),
  }),
  op("set_field", { index, value }),
  op("add_field", { label, value }),
  op("add_row", { cells: z.array(text(100)).min(1).max(12) }),
  op("add_counter", counter),
  ...["remove_item", "check", "uncheck"].map((k) => op(k, { index })),
];
export const editSchema = z.strictObject({
  operations: z.array(z.discriminatedUnion("op", edits)).min(1).max(12),
});
const actionSchema = z.discriminatedUnion("op", [
  ...edits,
  ...["tick", "increment", "decrement", "vote", "star"].map((k) =>
    op(k, { index }),
  ),
  ...["reset", "start", "pause", "next", "back", "pick"].map((k) => op(k)),
]);
export const mutationSchema = z.union([
  actionSchema,
  editSchema,
  z.strictObject({ instruction: text(2000) }),
]);
export const creationSchema = z.union([
  z.strictObject({ description: z.string().trim().min(1).max(20000) }),
  z.strictObject({
    type: z.enum(Object.keys(artifactTypes)),
    title,
    items: z.string().max(10000).optional(),
  }),
  z.strictObject({ artifact: artifactSchema, pinned: z.boolean().optional() }),
]);

export function artifactIntent(s) {
  return (
    /^(?:(?:please |can you |could you )?(?:(?:make|build|create|generate) (?:me |.{0,80}\b(?:checklist|list|tracker|routine|poll|table|comparison|counter|card|artifact)\b)|compare (?:these |the |.+ (?:vs\.?|and) ))|(?:an? )?(?:packing list|habit tracker|(?:morning|evening|daily|bedtime) routine|poll:|checklist:|comparison table)\b)/i.test(
      s,
    ) || /^(?:a )?(?:poll|checklist)\s*:/i.test(s)
  );
}
const pin =
  /\b(?:and (?:please )?pin(?: it)?|(?:please )?pin it)(?: for me)?(?: please)?[.!?]*$/i;
export const wantsPin = (s) => pin.test(s);
const parts = (s) =>
  s
    .split(/[,\n]+/)
    .map(plain)
    .filter(Boolean);
export function draft(type, title, items = "") {
  const base = { type, title };
  const entries = parts(items);
  switch (type) {
    case "checklist":
    case "packing":
      return {
        ...base,
        sections: [{ items: entries.map((text) => ({ text, done: false })) }],
      };
    case "tracker":
      if (!entries.length)
        return {
          ...base,
          counters: [{ label: title.length <= 60 ? title : "Count", count: 0 }],
        };
      return {
        ...base,
        counters: entries.map((s) => {
          const [, label, target, unit] = s.match(/^(.+?)\s+(\d+)\s*(.*)$/) || [
            null,
            s,
          ];
          return {
            label,
            count: 0,
            ...(target && { target: +target }),
            ...(unit && { unit }),
          };
        }),
      };
    case "routine":
      return {
        ...base,
        steps: (entries.length ? entries : [title]).map((s) => {
          const [, text, n, u] = s.match(
            /^(.+?)\s+(\d+)\s*(s(?:ec(?:onds?)?)?|m(?:in(?:utes?)?)?)$/i,
          ) || [null, s];
          return { text, ...(n && { seconds: +n * (/m/i.test(u) ? 60 : 1) }) };
        }),
      };
    case "card":
      return {
        ...base,
        fields: (entries.length ? entries : ["Notes"]).map((s) => {
          const [label, ...rest] = s.split(":");
          return { label, value: rest.join(":") };
        }),
      };
    case "table": {
      const [columns, ...rows] = entries.map((s) => s.split("|"));
      return rows.length && columns.length > 1
        ? { ...base, columns, rows }
        : {
            ...base,
            columns: ["Option"],
            rows: (entries.length ? entries : ["Option A", "Option B"]).map(
              (s) => [s],
            ),
          };
    }
    case "poll":
      return { ...base, options: entries.length ? entries : ["Yes", "No"] };
  }
}
export function fromText(raw, type = "checklist", fallback = false) {
  const cleaned = raw
    .replace(pin, "")
    .replace(/[,\s]+$/, "")
    .trim();
  const input = fallback
    ? cleaned.replace(
        /^(?:(?:please|can you|could you) )?(?:make|build|create|generate) (?:me )?(?:an? )?/i,
        "",
      )
    : cleaned;
  const [, heading, rest] = input.match(/^([^:\n]*)(?:[:\n]([\s\S]*))?$/);
  let name = heading,
    items = rest || "";
  if (fallback && !items) {
    const match = heading.match(/^(.+?) for (.+)$/i);
    if (match) {
      [, name, items] = match;
      if (!/[,]|\b(?:and|or)\b/i.test(items)) name = items;
    } else if (heading.includes(",")) {
      name = "Checklist";
      items = heading;
    } else items = heading;
  }
  if (fallback) {
    name = plain(name).slice(0, 100);
    items = parts(items.replace(/\s+(?:and|or)\s+/gi, ","))
      .slice(0, 60)
      .map((s) => s.slice(0, 160))
      .join("\n");
  }
  return draft(type, name || artifactTypes[type], items);
}

const collection = (a) =>
  a.sections?.flatMap((s) => s.items) ||
  a.counters ||
  a.steps ||
  a.options ||
  a.fields ||
  a.rows;
const unquote = (s) => s.trim().replace(/^["'“‘]|["'”’]$/g, "");
export function localEdit(a, s) {
  const rename = s.match(/^rename (?:it )?to (.+)$/i);
  if (rename) return { op: "rename", title: unquote(rename[1]) };
  const section = s.match(/^add (?:a )?section (.+)$/i);
  if (section) return { op: "add_section", title: unquote(section[1]) };
  const field = s.match(/^set (.+?)(?: to |:\s*)(.*)$/i);
  if (field && a.fields)
    return {
      op: "set_field",
      index: a.fields.findIndex(
        (f) => f.label.toLowerCase() === field[1].toLowerCase(),
      ),
      value: field[2],
    };
  const m = s.match(/^(add|remove|tick|check|uncheck|untick) (.+)$/i);
  if (!m) return;
  const verb = m[1].toLowerCase();
  if (verb === "add") {
    const text = unquote(m[2]);
    if (a.counters) return { op: "add_counter", label: text, count: 0 };
    if (a.fields) return { op: "add_field", label: text, value: "" };
    if (a.rows) return { op: "add_row", cells: text.split("|") };
    return { op: "add_item", text };
  }
  const target = unquote(m[2].replace(/^the | item$/gi, "")).toLowerCase();
  if (!target) return;
  const names = collection(a).map((x) =>
    (x.text || x.label || (Array.isArray(x) ? x[0] : x)).toLowerCase(),
  );
  let index = names.indexOf(target);
  if (index < 0 && names.filter((x) => x.includes(target)).length === 1)
    index = names.findIndex((x) => x.includes(target));
  if (index >= 0)
    return {
      op:
        verb === "remove"
          ? "remove_item"
          : verb.startsWith("un")
            ? "uncheck"
            : "check",
      index,
    };
}

export function addressedEdit(items, raw) {
  const m = raw.match(
    /^((?:add|remove|tick|check|uncheck|untick) .+) (?:to|from|on|in) (?:the |my )?(.+?)\s*[.!?]?$/i,
  );
  if (!m || /^(?:shopping|grocery|to-?do) list$/i.test(m[2])) return;
  const words = (s) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const terms = words(m[2]).filter(
    (w) => !["list", "checklist", "artifact"].includes(w),
  );
  if (!terms.length) return;
  const matches = items.filter(
    (x) =>
      x.kind === "artifact" &&
      !x.archived &&
      terms.every((w) => words(x.title).includes(w)),
  );
  const item =
    matches.find((x) => x.title.toLowerCase() === m[2].toLowerCase()) ||
    matches.sort((a, b) => a.title.length - b.title.length)[0];
  if (item) return { key: item.id, instruction: m[1] };
}

export function applyOperation(a, p, o, ensure) {
  const all = collection(a);
  const i = o.index,
    entry = all[i];
  if (i !== undefined) ensure(entry, "I couldn’t find that entry.");
  const list = !!a.sections;
  switch (o.op) {
    case "rename":
      a.title = o.title;
      break;
    case "add_section":
      ensure(list);
      a.sections.push({ title: o.title, items: [] });
      break;
    case "add_item":
      if (list) {
        const section = a.sections[o.section ?? a.sections.length - 1];
        ensure(section && !o.seconds && (!o.qty || a.type === "packing"));
        section.items.push({
          text: o.text,
          done: false,
          ...(o.qty && { qty: o.qty }),
        });
      } else {
        ensure(
          o.section === undefined &&
            !o.qty &&
            (a.steps || (a.options && !o.seconds)),
        );
        all.push(
          a.steps
            ? { text: o.text, ...(o.seconds && { seconds: o.seconds }) }
            : o.text,
        );
      }
      break;
    case "add_field":
      ensure(a.fields);
      a.fields.push({ label: o.label, value: o.value });
      break;
    case "add_counter": {
      ensure(a.counters);
      const { op, ...fields } = o;
      all.push(fields);
      break;
    }
    case "add_row":
      ensure(a.rows);
      all.push(o.cells);
      break;
    case "set_field":
      ensure(a.fields);
      entry.value = o.value;
      break;
    case "remove_item":
      if (list) {
        const { items } = a.sections.find((s) => s.items.includes(entry));
        items.splice(items.indexOf(entry), 1);
      } else {
        all.splice(i, 1);
        for (const k of ["vote", "pick", "current"]) {
          if (p[k] > i) p[k]--;
          else if (p[k] === i) {
            if (k === "current")
              Object.assign(p, { started_at: null, elapsed: 0 });
            else delete p[k];
          }
        }
      }
      break;
    case "tick":
    case "check":
    case "uncheck":
      ensure(list);
      entry.done = o.op === "tick" ? !entry.done : o.op === "check";
      break;
    case "increment":
    case "decrement":
      ensure(a.counters);
      entry.count = Math.max(0, entry.count + (o.op === "increment" ? 1 : -1));
      break;
    case "star":
      ensure(a.rows);
      p.pick = p.pick === i ? null : i;
      break;
    case "vote":
      ensure(a.options);
      p.vote = p.vote === i ? null : i;
      delete p.pick;
      break;
    case "pick":
      ensure(a.options);
      p.pick = randomInt(all.length);
      break;
    case "reset":
      if (a.counters) for (const c of all) c.count = 0;
      else {
        ensure(a.steps);
        Object.assign(p, { current: 0, started_at: null, elapsed: 0 });
      }
      break;
    case "start":
      ensure(a.steps && all[p.current]);
      p.started_at ??= Date.now();
      break;
    case "pause":
      ensure(a.steps && p.started_at != null);
      p.elapsed += Math.max(0, Date.now() - p.started_at);
      p.started_at = null;
      break;
    case "next":
    case "back":
      ensure(a.steps);
      p.current = Math.max(
        0,
        Math.min(all.length, p.current + (o.op === "next" ? 1 : -1)),
      );
      p.elapsed = 0;
      p.started_at =
        p.current < all.length && p.started_at != null ? Date.now() : null;
      break;
  }
}

export function artifactFields(data, progress, check) {
  const a = artifactSchema.parse(data);
  progress ??= a.steps ? { current: 0, started_at: null, elapsed: 0 } : {};
  const content =
    a.sections?.flatMap((s) => [
      s.title,
      ...s.items.map((i) => (i.done ? "✓ " : "○ ") + listText(i)),
    ]) ||
    a.counters?.map((c) => c.label + " " + counterText(c)) ||
    a.steps?.map((s) => s.text + (s.seconds ? " · " + clock(s.seconds) : "")) ||
    a.fields?.map((f) => f.label + ": " + f.value) ||
    a.options ||
    [a.columns, ...a.rows].map((r) => r.join(" · "));
  const body = [
    a.title,
    artifactTypes[a.type] + " · " + summary(a, progress),
    ...content,
    a.options?.[progress.pick],
  ]
    .filter(Boolean)
    .join("\n");
  check(body);
  return { kind: "artifact", title: a.title, artifact: a, progress, body };
}
