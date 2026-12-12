export const captureKinds = [
  "link",
  "video",
  "shopping",
  "recipe",
  "contact",
  "task",
  "ai_snippet",
  "note",
  "heard",
];
export const kinds = [...captureKinds, "artifact"];
export function sensitive(text = "") {
  const s = text.normalize("NFKC").replace(/[\u200b-\u200f]/g, "");
  if (
    /\b(?:password|pw|pwd|passcode|pin|token|api[ _-]?key)\s*(?:is\s+|[:=]\s*)\S|\b(?:password|pw|pwd|pin)\s*\d{3,}|\b(?:user(?:name)?|login)\s*[:=]\s*\S+\s+\S*[^\s\w]\S{4,}/i.test(
      s,
    )
  )
    return true;
  if (
    /\b(?:pass(?:word|code|wd)?|pwd?|pin(?: code)?|secret|api[ _-]?key|(?:access |auth |refresh )?token)\s*[:=]\s*\S|\blogin (?:for .{1,80}? )?(?:is\s|[:=])|\b(?:password|passcode|passwd|pwd?|api[ _-]?key|token)\s+(?:is\s+)?(?!reset\b|manager\b|reminder\b|policy\b|change\b|expired\b|recovery\b|for\b)\S{3,}|\bpin\s+(?:is\s+)?\d{3,}|\b(?:password|pin) for .{1,60}? (?:is |\d{4,})|\bbearer\s+\S+|:\/\/[^/\s]+:[^/\s]+@/i.test(
      s,
    )
  )
    return true;
  if (
    /(?:sk[-_](?:live_|test_|proj-)?|gh[pousr]_|github_pat_|xox[baprs]-|AIza|AKIA|\d{6,12}:)[\w-]{12,}|eyJ[\w-]+\.[\w-]+\.[\w-]+|-----BEGIN .*PRIVATE KEY-----/i.test(
      s,
    )
  )
    return true;
  return (
    /(?:@|\b(?:user(?:name)?|login)\b)/i.test(s) &&
    s
      .split(/[\s:=]+/)
      .some(
        (t) =>
          !t.includes("@") &&
          t.length >= 8 &&
          new Set(t).size >= 6 &&
          /[a-z]/i.test(t) &&
          /\d/.test(t) &&
          (/[A-Z]/.test(t) || /[^\w]/.test(t) || t.length >= 12),
      )
  );
}
export function linkIn(text) {
  const raw = text
    .match(/(?:https?:\/\/|www\.)[^\s<>"]+/i)?.[0]
    ?.replace(/[.,;!)?]+$/, "");
  if (raw)
    try {
      return new URL(/^www/i.test(raw) ? "https://" + raw : raw).href;
    } catch {}
}
const split = (t) =>
  t
    .split(/\s*(?:,|\n|;|\band\b|&)\s*/i)
    .map((x) => x.replace(/^[-*•]\s*/, "").trim())
    .filter(Boolean);
const shoppingPrefix =
  /^(?:add|buy|get|pick up|grab|need(?: to buy)?|we need|groceries|shopping(?: list)?)\b[ :\n-]*/i;
const task =
  /^(?:i (?:need|have|want) to |remember to |remind me to |to-?do\b|task\b|book |call |email |send |text |pay |finish |write |clean |wash |make |schedule |plan |fix |renew |order |take |do |submit |water |reply |check |tidy |read |return |cancel |put |walk |organize |organise |update |prepare |go to |fold |sort |print |start |meet |pack |\[ \])/i;
const ingredients =
  /^\s*[-•*]?\s*[\d½¼¾].*?(?:g\b|oz\b|cups?\b|tsp\b|tbsp\b|ml\b|\s+[a-z])/i;
function recipe(text) {
  const [before, after = ""] = text.split(
    /\b(?:directions|instructions|steps?|method|preparation)\s*:?\s*/i,
  );
  let parts = before.split(/\bingredients?\b\s*:?/i);
  const lines = parts[0].trim().split("\n");
  const title =
    (ingredients.test(lines[0]) ? "" : lines.shift())
      .replace(/^recipe[: -]*/i, "")
      .trim() || "Recipe";
  const source = (parts[1] || lines.join("\n")).trim();
  const items = source
    .split(source.includes("\n") ? /[;\n]+/ : /[,;]+/)
    .map((x) => x.replace(/^\s*[-•*]\s*/, "").trim())
    .filter(Boolean);
  const idx = after
    ? -1
    : items.findIndex((x) =>
        /^(?:\d+[.)]|mix |cook |heat |bake |boil |combine |add |stir |preheat )/i.test(
          x,
        ),
      );
  const steps = (idx >= 0 ? items.splice(idx).join("\n") : after)
    .split(/\n|(?<=\.)\s+(?=\D)/)
    .map((x) => x.replace(/^\s*\d+[.)]\s*/, "").trim())
    .filter(Boolean);
  return { title, ingredients: items, steps };
}
export function classify(text, force) {
  const url = linkIn(text);
  const phone = text.match(/(?:\+?\d|\(\d)[\d(). -]{5,}\d/)?.[0];
  const email = text.match(/[\w.+-]+@[\w.-]+\.\w+/)?.[0];
  const lines = text.split("\n");
  let kind = force;
  if (!kind) {
    if (url)
      kind =
        /(^|\.)(?:youtube\.com|youtu\.be|tiktok\.com|vimeo\.com|twitch\.tv|dailymotion\.com)$/.test(
          new URL(url).hostname,
        ) || /instagram\.com\/(?:reels?|tv)\//i.test(url)
          ? "video"
          : "link";
    else if (
      /^(?:chatgpt|claude|gemini|ai(?: snippet| output)?)\b|as an ai language model|^here['’]s (?:a|an|the) .*?(?:you|:)|```/im.test(
        text,
      )
    )
      kind = "ai_snippet";
    else if (
      /\bingredients\b|^recipe[: ]|\b(?:method|directions|instructions):/i.test(
        text,
      ) ||
      lines.filter((l) => ingredients.test(l)).length >= 2
    )
      kind = "recipe";
    else if (
      /\b(?:said|told me|mentioned|i heard|on the phone|was told|heard that)\b/i.test(
        text,
      )
    )
      kind = "heard";
    else if (task.test(text)) kind = "task";
    else if (email || phone) kind = "contact";
    else if (
      /^add .+ to (?:my |the )?(?:shopping|grocery) list/i.test(text) ||
      /^(?:buy|groceries|shopping|pick up|grab|we need)\b/i.test(text) ||
      (/\b(?:milk|eggs?|bread|cheese|apples?|butter|bananas?|tomatoes|oats|coffee|rice|yogurt|avocados?|toilet paper|spinach|onions?|carrots?|potatoes|lemons?|flour|soap|pasta)\b/i.test(
        text,
      ) &&
        text.length < 90 &&
        !/[.!?]$/.test(text)) ||
      (/,/.test(text) &&
        split(text).length >= 3 &&
        split(text).every((x) => x.split(" ").length < 4))
    )
      kind = "shopping";
    else kind = "note";
  }
  const result = { kind, title: lines[0].slice(0, 150), url };
  if (kind === "shopping") {
    result.entries = split(
      text
        .replace(shoppingPrefix, "")
        .replace(/\s+to (?:my |the )?(?:shopping |grocery )?list$/i, ""),
    );
    if (!result.entries.length) result.entries = [text];
  }
  if (kind === "contact")
    Object.assign(result, {
      phone,
      email,
      title:
        text
          .replace(phone || "", "")
          .replace(email || "", "")
          .replace(/[\s:,-]+$/, "")
          .trim() ||
        phone ||
        email ||
        "Contact",
    });
  if (kind === "recipe") Object.assign(result, recipe(text));
  if (kind === "task") {
    const m = text.match(/(\d+)\s*(min(?:ute)?s?|hours?|hrs?)\b/i);
    result.minutes = m
      ? Math.min(1440, Math.max(1, +m[1] * (/^h/i.test(m[2]) ? 60 : 1)))
      : /call |email |text |pay |water /i.test(text)
        ? 5
        : /write |clean |prepare /i.test(text)
          ? 20
          : 10;
    result.title =
      result.title
        .replace(
          /^(?:to-?do|task|i need to|remember to|remind me to)[: -]+/i,
          "",
        )
        .replace(/\s*[-(]?\d+\s*(?:min(?:ute)?s?|hours?|hrs?)\)?$/i, "") ||
      result.title;
  }
  return result;
}
export function tinySteps(text) {
  if (/call |book |phone /i.test(text))
    return [
      "Pick up your phone",
      "Find the number",
      "Say the first sentence to yourself",
      "Tap call",
    ];
  if (/email|write|send|draft|reply|submit/i.test(text))
    return [
      "Open your laptop",
      "Open a blank draft",
      "Write just one line",
      "Add the details when you’re ready",
    ];
  if (/clean|tidy|wash|laundry|fold|sort/i.test(text))
    return [
      "Stand up and stretch",
      "Pick just one small spot",
      "Put one thing in its place",
      "Try one more if it feels easy",
    ];
  return [
    "Take one slow breath",
    "Get one thing you’ll need",
    "Try the very first motion",
    "Spend a minute on just that part",
  ];
}
export const periods = [
  "today",
  "yesterday",
  "this week",
  "last week",
  "this month",
  "last month",
];
export function parseQuery(input) {
  let q = input
    .toLowerCase()
    .replace(/[’']s\b/g, "")
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .replace(/\s+/g, " ");
  const period = periods.find((t) => q.includes(t));
  if (period) q = q.replace(period, "");
  let kind;
  for (const [k, re] of Object.entries({
    artifact: /\bartifacts?\b/,
    shopping: /\b(?:shopping|groceries|grocery)(?: list)?\b/,
    contact: /\b(?:contacts?|numbers?|phones?|emails?)\b/,
    recipe: /\brecipes?\b/,
    task: /\b(?:tasks?|todos?|to do)(?: list)?\b/,
    video: /\bvideos?\b/,
    link: /\b(?:links?|bookmarks?)\b/,
    ai_snippet: /\b(?:ai )?snippets?\b/,
    heard: /\b(?:heard|said|told me)\b/,
    note: /\bnotes?\b/,
  })) {
    if (re.test(q)) {
      kind = k;
      q = q.replace(re, "");
      break;
    }
  }
  q = q
    .replace(
      /\b(?:find|search|that|the|for|from|this|my|on|in|me|a|an|show|what|is|where|all|did|i|saved|please|about|are|of|was|do|have)\b/g,
      " ",
    )
    .trim()
    .replace(/\s+/g, " ");
  return { kind, period, q };
}
export function local(date, timezone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((x) => [x.type, x.value]),
  );
  return {
    day: [parts.year, parts.month, parts.day].join("-"),
    minute: +parts.hour * 60 + +parts.minute,
  };
}
export function inPeriod(created, period, timezone) {
  if (!period) return true;
  const day = Date.parse(local(created, timezone).day),
    today = Date.parse(local(Date.now(), timezone).day),
    d = new Date(today),
    ms = 86400000;
  const monday = today - ((d.getUTCDay() + 6) % 7) * ms;
  const month = (n) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1);
  const ranges = {
    today: [today, today + ms],
    yesterday: [today - ms, today],
    "this week": [monday, monday + 7 * ms],
    "last week": [monday - 7 * ms, monday],
    "this month": [month(0), month(1)],
    "last month": [month(-1), month(0)],
  };
  const [start, end] = ranges[period];
  return day >= start && day < end;
}
