import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { signedLaunch } from "../test/telegram-fixture.js";
import sharp from "sharp";
import { createService } from "../server/service.js";
import { createApp } from "../server/http.js";
import { homeCard } from "../server/bot.js";
import assert from "node:assert/strict";
process.env.PLAYWRIGHT_BROWSERS_PATH ||= resolve(".pw-browsers");
const { chromium } = await import("playwright");
const dir = "screenshots-review";
const miniAppOnly = process.argv.includes("--miniapp");
const archiveOnly = process.argv.includes("--autoarchive");
const categoriesOnly = process.argv.includes("--categories");
const artifactsOnly = process.argv.includes("--artifacts");
const homeOnly = process.argv.includes("--home");
mkdirSync(dir, { recursive: true });
const env = {
  DATA_DIR: mkdtempSync(tmpdir() + "/noggin-review-"),
  ...(miniAppOnly
    ? {
        ADMIN_TELEGRAM_IDS: "1,2",
        TELEGRAM_BOT_TOKEN: randomBytes(32).toString("hex"),
      }
    : { DEV_LOGIN: "1" }),
  TZ: "America/Chicago",
};
const thumb = await sharp(
  Buffer.from(
    `<svg width="700" height="380" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="a" x2="0" y2="1"><stop stop-color="#9b8ddd"/><stop offset="1" stop-color="#ffcea2"/></linearGradient></defs><rect width="700" height="380" fill="url(#a)"/><circle r="66" cx="433" cy="157" fill="#fff4bf"/><path d="M0 260Q78 192 175 201T478 212T700 157V380H0" fill="#85699f"/><path d="M0 220Q196 205 362 266T700 187V380H0" fill="#5e5987"/><path d="M0 320Q209 230 437 312T700 249V380H0" fill="#373961"/></svg>`,
  ),
)
  .png()
  .toBuffer();
const created = Date.now() - 8 * 3600000;
const day = 86400000;
let reviewTime = Date.now();
const service = createService(env, {
  ...(archiveOnly && { now: () => reviewTime }),
  created: (i) => (archiveOnly ? reviewTime : created + 25 * 60000 * i),
  preview: async (url) =>
    url.includes("youtu")
      ? {
          title: "A quiet morning in Kyoto",
          image: thumb,
          description: "A slow walk through the city as it wakes up.",
        }
      : {
          title: "The art of slowing down",
          description:
            "A field guide to making a little more room for the things that matter.",
          image: thumb,
        },
});
const server = createApp(service, env).listen(0, "127.0.0.1");
await once(server, "listening");
const base = "http://127.0.0.1:" + server.address().port;
let browser;
async function seedArchive(s) {
  const today = Date.now();
  const seed = async (kind, body) => (await s.capture({ kind, body })).item;
  reviewTime = today - 35 * day;
  await seed("link", "https://example.org/slow");
  const task = await seed("task", "Return library books");
  await s.patch(task.id, { action: "done" });
  reviewTime = today - 11 * day;
  const note = await seed("note", "Ideas for the balcony");
  await s.patch(note.id, { archived: true });
  reviewTime = today - 10 * day;
  await seed(
    "recipe",
    "Lemony basil pasta\nIngredients:\n200g pasta\n1 lemon\nSteps:\nMix.",
  );
  await seed("note", "A walk by the river");
  reviewTime = today - 4 * day;
  s.settings({ autoArchive: 28 });
  reviewTime = today - 2 * day;
  const poll = await s.createArtifact({
    type: "poll",
    title: "Friday dinner?",
    items: "Tacos, Curry",
  });
  await s.patch(poll.item.id, { archived: true });
  await seed("note", "A new little thing");
  reviewTime = today;
}
async function archiveReview(page, shot, s, send) {
  const prefix = send ? "autoarchive-miniapp-" : "autoarchive-";
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  if (!send) await page.goto(base + "/?review=1#now");
  await click("Settings");
  const age = page.getByLabel("Auto-archive", { exact: true });
  await age.selectOption("7");
  await page.getByText("Archived 2 older items.").waitFor();
  await shot(prefix + "settings", null, ".archive-notice");
  await page.getByText("View archive").click();
  await shot(prefix + "archive", null, ".archived-row");
  assert.equal(await page.locator(".archived-row").count(), 6);
  const bottom = await page.locator(".archived-row").last().boundingBox();
  const nav = await page.locator("nav").boundingBox();
  assert.ok(bottom.y + bottom.height < nav.y);
  if (send) await send("back_button_pressed");
  else await page.locator("header .back").click();
  await age.selectOption("3");
  await page.getByText("Archived 0 older items.").waitFor();
  await click("Inbox");
  await click("Archived 6");
  await click("Restore Friday dinner?");
  await page.getByText("Friday dinner?").waitFor({ state: "detached" });
  await click("Find");
  await page.getByRole("searchbox").fill("balcony");
  await page.locator(".archive-chip").waitFor();
  await click("Restore Ideas for the balcony");
  await page.locator(".archive-chip").waitFor({ state: "detached" });
  await click("Inbox");
  await click("Archived 4");
  await click("Restore all");
  await page.getByText("Restore all auto-archived (4)").waitFor();
  await click("Cancel");
  assert.equal(s.archive().length, 4);
  await click("Restore all");
  await page.locator("dialog .primary").click();
  await page.locator(".empty").waitFor();
  assert.equal(s.archive().length, 0);
  // Exercise a fresh batch and one-tap Undo after the visual review.
  await page.getByLabel("Inbox", { exact: true }).click();
  await click("Settings");
  await age.selectOption("never");
  await page.waitForFunction(
    () =>
      document.querySelector(".auto-archive select:enabled")?.value === "never",
  );
  await age.selectOption("1");
  await page.locator(".archive-notice button").click();
  await page.locator(".archive-notice").waitFor({ state: "detached" });
  assert.equal(s.archive().length, 0);
}
async function artifactReview(page, colorScheme, shot, s, fragment) {
  const seed = async (artifact) => (await s.createArtifact({ artifact })).item;
  const poll = await seed({
    type: "poll",
    title: "Friday night dinner?",
    options: ["Tacos", "Pizza", "Dumplings"],
  });
  await s.mutateArtifact(poll.id, { op: "vote", index: 1 });
  await s.mutateArtifact(poll.id, { op: "pick" });
  const table = await seed({
    type: "table",
    title: "A vacuum for the flat",
    columns: ["Model", "Price", "Run time"],
    rows: [
      ["Breeze", "$179", "35 min"],
      ["Willow", "$220", "50 min"],
      ["Pico", "$145", "25 min"],
    ],
  });
  await s.mutateArtifact(table.id, { op: "star", index: 1 });
  const routine = await seed({
    type: "routine",
    title: "Gentle mornings",
    steps: [
      { text: "Drink a glass of water" },
      { text: "Stretch by the window", seconds: 180 },
      { text: "Put the kettle on", seconds: 60 },
    ],
  });
  await s.mutateArtifact(routine.id, { op: "next" });
  const running = await s.mutateArtifact(routine.id, { op: "start" });
  const tracker = await seed({
    type: "tracker",
    title: "Little daily things",
    counters: [
      { label: "Water", count: 5, target: 8, unit: "glasses" },
      { label: "Stretching", count: 4, target: 10, unit: "min" },
      { label: "Reading", count: 16, target: 20, unit: "pages" },
    ],
  });
  const checklist = await seed({
    type: "checklist",
    title: "Moving house",
    sections: [
      {
        title: "This week",
        items: [
          { text: "Collect boxes", done: true },
          { text: "Book the van", done: true },
          { text: "Change my address", done: false },
        ],
      },
      {
        title: "Moving day",
        items: [
          { text: "Pack the kettle last", done: false },
          { text: "Take a photo of the meter", done: false },
          { text: "Water the plants", done: false },
        ],
      },
    ],
  });
  await s.patch(checklist.id, { pinned: true });
  const prefix = fragment ? "artifact-miniapp-" : "artifact-";
  if (fragment) {
    await page.goto(base + "/?artifact=" + checklist.id + "#" + fragment);
    await page.locator(".widget-checklist").waitFor();
    await page.evaluate(() =>
      Telegram.WebView.receiveEvent("safe_area_changed", {
        top: 12,
        bottom: 16,
      }),
    );
    await page.evaluate(() =>
      Telegram.WebView.receiveEvent("back_button_pressed"),
    );
  } else await page.goto(base + "/?review=1#inbox/artifact");
  await shot(prefix + "list", null, ".artifactlist .itemrow");
  await page.getByText("New artifact").click();
  await shot(prefix + "new", null, "dialog");
  await page.getByLabel("Close", { exact: true }).click();
  for (const x of [checklist, tracker, table, poll, routine]) {
    const type = x.artifact.type;
    if (type === "routine")
      await page.clock.setFixedTime(
        new Date(running.item.progress.started_at + 68000),
      );
    await shot(
      prefix + type,
      "item/" + x.id + "/inbox/artifact",
      ".widget-" + type,
    );
    assert.ok(
      await page
        .locator(".widget")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    );
  }
  assert.equal(
    await page.locator('[role="timer"]').textContent(),
    "1:52remaining",
  );
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.getByText("Resume").waitFor();
  await page.locator("header .back").click();
  await page.getByText("Little daily things").click();
  await page.getByLabel("Add to Water").evaluate((button) => {
    button.click();
    button.click();
    button.click();
  });
  await page.locator(".tally b").filter({ hasText: "8" }).waitFor();
  assert.equal(s.get(tracker.id).artifact.counters[0].count, 8);
  await page.locator("header .back").click();
  await page.getByText("Moving house").click();
  await page.getByRole("checkbox", { name: "Change my address" }).click();
  await page.getByText("3 of 6 ticked").waitFor();
  assert.equal(s.get(checklist.id).artifact.sections[0].items[2].done, true);
  if (fragment)
    assert.ok(
      await page.evaluate(() =>
        window.events.some(
          (e) => e.event === "web_app_trigger_haptic_feedback",
        ),
      ),
    );
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByText("2 of 6 ticked").waitFor();
  await page.locator("header .back").click();
  await page.getByText("New artifact").click();
  await page.getByText("Note card").click();
  await page.getByLabel("Title").fill("Things to remember");
  await page.getByLabel("Items (optional)").fill("Name: Taylor");
  await page.getByText("Make artifact").click();
  await page
    .getByRole("textbox", { name: "Name", exact: true })
    .fill("<script>test</script>");
  await page.getByText("Save", { exact: true }).click();
  await page.getByText("Saved", { exact: true }).waitFor();
  assert.ok((await s.items("Taylor")).length === 0);
  assert.equal(await page.locator(".widget script").count(), 0);
  await page.locator("header .back").click();
  await page.getByText("New artifact").click();
  await page.getByText("Describe it").click();
  await page
    .getByLabel("What would you like to make?")
    .fill("Moving: <b>Boxes</b>, <script>test</script>");
  await page.getByText("Make artifact").click();
  await page.getByText("I made a simple checklist locally.").waitFor();
  await page.getByText("<b>Boxes</b>", { exact: true }).waitFor();
  assert.equal(await page.locator(".widget b, .widget script").count(), 0);
}

async function miniAppReview(page, colorScheme, shot) {
  const dark = colorScheme === "dark";
  const id = dark ? 2 : 1;
  const s = service.scoped(id);
  await s.capture({ body: "Reply to Jamie’s email 10 min" });
  await s.capture({ body: "Water the plants" });
  await s.capture({ body: "Call Sam" });
  await s.capture({ body: "Oat milk, bread, apples", kind: "shopping" });
  const colors = {
    bg_color: dark ? "#182533" : "#ffffff",
    secondary_bg_color: dark ? "#101a26" : "#f0f4f8",
    text_color: dark ? "#f5f8ff" : "#162638",
    hint_color: dark ? "#8296ac" : "#8997a6",
    button_color: dark ? "#347ec0" : "#1473b8",
    button_text_color: "#ffffff",
    link_color: dark ? "#78c3ff" : "#1167ab",
  };
  const other = dark ? "light" : "dark";
  await page.emulateMedia({ colorScheme: other });
  await page.locator(".login").waitFor();
  assert.equal(
    await page.locator('script[src*="telegram-web-app"]').count(),
    0,
  );
  // Exercise the vendored SDK and real HTTP sign-in using a simulated host.
  await page.addInitScript(() => {
    window.events = [];
    window.TelegramWebviewProxy = {
      postEvent(event, data) {
        events.push({ event, data: JSON.parse(data || "null") });
      },
    };
  });
  const fragment = new URLSearchParams({
    tgWebAppData: signedLaunch(env.TELEGRAM_BOT_TOKEN, id),
    tgWebAppVersion: "8.0",
    tgWebAppThemeParams: JSON.stringify(colors),
  });
  if (artifactsOnly)
    return artifactReview(page, colorScheme, shot, s, fragment);
  await page.goto(base + "/?review=1#" + fragment);
  await page.locator(".focus").waitFor();
  assert.equal(new URL(page.url()).hash, "");
  const send = (event, data) =>
    page.evaluate(
      ([event, data]) => Telegram.WebView.receiveEvent(event, data),
      [event, data],
    );
  await send("safe_area_changed", { top: 12, bottom: 16 });
  await send("content_safe_area_changed", { top: 8, bottom: 4 });
  await send("viewport_changed", { height: 844, is_state_stable: true });
  assert.equal(
    await page.locator("html").getAttribute("data-theme"),
    colorScheme,
  );
  assert.equal(
    await page
      .locator("nav")
      .evaluate((el) => getComputedStyle(el).paddingBottom),
    "30px",
  );
  if (archiveOnly) return archiveReview(page, shot, s, send);
  await shot("miniapp", null, ".focus");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.locator(".manage-link").click();
  await page.getByLabel("Edit Tasks").click();
  await page.locator("dialog .folder-form").waitFor();
  await send("back_button_pressed");
  await page.locator("dialog").waitFor({ state: "detached" });
  await send("back_button_pressed");
  await page.locator(".manage-link").waitFor();
  await send("back_button_pressed");
  await page.locator(".focus").waitFor();
  await page.locator(".focus h1 button").click();
  await page.waitForFunction(() => Telegram.WebApp.BackButton.isVisible);
  await send("back_button_pressed");
  await page.locator(".focus").waitFor();
  await page.getByLabel("Capture", { exact: true }).click();
  await page.locator("dialog").waitFor();
  await send("back_button_pressed");
  await page.waitForFunction(() => !Telegram.WebApp.BackButton.isVisible);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.locator(".yay").waitFor();
  await page.getByLabel("Lists", { exact: true }).click();
  await page.getByRole("checkbox").first().click();
  await page.locator('[aria-checked="true"]').waitFor();
  const events = await page.evaluate(() => window.events);
  assert.ok(events.some((e) => e.event === "web_app_ready"));
  assert.ok(events.some((e) => e.event === "web_app_expand"));
  assert.deepEqual(
    events
      .filter((e) => e.event === "web_app_trigger_haptic_feedback")
      .map((e) => e.data.type),
    ["notification", "selection_change"],
  );
  await send("theme_changed", {
    theme_params: { bg_color: dark ? "#ffffff" : "#121212" },
  });
  await page.locator('html[data-theme="' + other + '"]').waitFor();
  await send("viewport_changed", { height: 710, is_state_stable: true });
  assert.equal(
    await page
      .locator("nav")
      .evaluate((el) => el.getBoundingClientRect().bottom),
    710,
  );
  // A new unapproved launch must never fall back to the previous user's cookie.
  fragment.set("tgWebAppData", signedLaunch(env.TELEGRAM_BOT_TOKEN, 3));
  await page.goto(base + "/?review=2#" + fragment);
  await page.getByText(/Send \/start/).waitFor();
  assert.equal(await page.locator("main").count(), 0);
}
async function categoryReview(page, s, shot) {
  const category = (input) => s.createCategory(input).category.id;
  const gifts = category({
    name: "Gift ideas",
    emoji: "🎁",
    color: "#d26390",
    position: 0,
    description: "Birthday gifts",
  });
  const birthdays = category({
    name: "Birthdays",
    parentId: gifts,
    emoji: "🎂",
    color: "#e57f51",
  });
  const holidays = category({
    name: "Holidays",
    parentId: gifts,
    emoji: "⭐",
    color: "#d69a32",
  });
  category({ name: "Travel", emoji: "✈️", color: "#548dd4", position: 2 });
  const save = async (body, subcategoryId) =>
    (await s.capture({ body, categoryId: gifts, subcategoryId })).item;
  await save("Handmade mug for Alex", holidays);
  await save("Wildflower seeds for Mum", birthdays);
  const item = await save("Pottery class for two", birthdays);
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.goto(base + "/?review=1#settings");
  await page.locator(".manage-link").click();
  await shot("categories-list", null, ".folder-list");
  await click("Edit Gift ideas");
  await page
    .locator(".folder-form textarea")
    .fill("Birthday gifts, presents and little surprises");
  await shot("categories-edit", null, ".folder-form");
  await click("Save changes");
  await page.locator("dialog").waitFor({ state: "detached" });
  assert.match(s.category(gifts).description, /little surprises/);
  // Start a new view without the save confirmation over the Inbox.
  await page.reload();
  await click("Inbox");
  await click("Gift ideas 3");
  await click("Birthdays 2");
  await page.locator(".itemrow").nth(2).waitFor({ state: "detached" });
  assert.equal(await page.locator(".itemrow").count(), 2);
  await shot("categories-inbox", null, ".subchips");
  await page.getByText(item.title).click();
  await page.locator(".move-trigger").click();
  await shot("categories-picker", null, ".move-options");
  await page.locator(".move-options").getByText("Holidays").click();
  await page.locator(".move-trigger").filter({ hasText: "Holidays" }).waitFor();
  await click("Undo");
  await page
    .locator(".move-trigger")
    .filter({ hasText: "Birthdays" })
    .waitFor();
  await page.locator("header .back").click();
  await page.locator(".subchips [aria-pressed=true]").waitFor();
  await click("Settings");
  await page.locator(".manage-link").click();
  await click("Add category");
  await page.getByLabel("Name", { exact: true }).fill("Reading");
  await page.locator(".swatches").getByText("📚").click();
  await click("Mint");
  await page.locator("dialog .primary").click();
  await click("Edit Reading");
  await click("Add subcategory");
  await page.getByText("Inside Reading").waitFor();
  assert.equal(await page.getByLabel("Name", { exact: true }).inputValue(), "");
  assert.equal(
    await page.getByLabel("Emoji", { exact: true }).inputValue(),
    "📁",
  );
  await page.getByLabel("Name", { exact: true }).fill("Fiction");
  await page.locator("dialog .primary").click();
  await click("Edit Fiction");
  await click("Hide");
  await page.getByText(/Hidden · tap/).waitFor();
  await click("Edit Fiction");
  await click("Restore");
  await click("Edit Reading");
  await click("Delete");
  await page.locator("dialog .primary").click();
  await page.getByLabel("Edit Reading").waitFor({ state: "detached" });
  await click("Undo");
  await page.getByLabel("Edit Fiction").waitFor();
  await click("Move Reading up");
  await page.getByText("Order updated").waitFor();
  assert.equal(s.categories().at(-2).name, "Reading");
  await click("Capture");
  await page.getByLabel("Capture text").fill("A novel for the weekend");
  await click("Save");
  await click("Move");
  await page.locator(".move-options").getByText("Fiction").click();
  await page.getByText("Moved to Fiction").waitFor();
  assert.equal(s.category((await s.items())[0].subcategoryId).name, "Fiction");
}
async function telegramMock(page, items, theme) {
  const [text, rows, { entities }] = homeCard(items);
  await page.setContent(`<meta name="viewport" content="width=device-width">
    <style>
      body { background: #d1e5d5; margin: 12px; font: 15px/1.25 Roboto, sans-serif }
      article { background: white; border-radius: 16px 16px 16px 4px; padding: 12px 16px; white-space: pre-wrap }
      section { display: flex; gap: 4px; margin-top: 4px }
      span { flex: 1; text-align: center; font-weight: 600; padding: 10px;
        border-radius: 8px; background: #477365; color: white }
      @media (prefers-color-scheme: dark) {
        body { background: #0e1621; color: white }
        article { background: #182533 }
        span { background: #30455c }
      }
    </style><article></article>`);
  await page.evaluate(
    ({ text, rows, entities }) => {
      const card = document.querySelector("article");
      let start = 0;
      for (const { offset, length } of entities) {
        card.append(text.slice(start, offset));
        const heading = document.createElement("b");
        heading.textContent = text.slice(offset, offset + length);
        card.append(heading);
        start = offset + length;
      }
      card.append(text.slice(start));
      for (const row of rows) {
        const section = document.createElement("section");
        for (const button of row) {
          const span = document.createElement("span");
          span.textContent = button.text;
          section.append(span);
        }
        document.body.append(section);
      }
    },
    { text, rows, entities },
  );
  await page.screenshot({
    path: dir + "/home-telegram-" + theme + ".png",
    fullPage: true,
    scale: "css",
  });
}
function tone() {
  const data = Buffer.alloc(44 + 8000 * 2 * 6);
  data.write("RIFF");
  data.writeUInt32LE(data.length - 8, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(8000, 24);
  data.writeUInt32LE(16000, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(data.length - 44, 40);
  for (let i = 44; i < data.length; i += 2)
    data.writeInt16LE(Math.sin(i * 0.11) * 1800, i);
  return data;
}
try {
  if (archiveOnly) {
    for (const [i, name] of ["light", "dark"].entries()) {
      const id = miniAppOnly
        ? i + 1
        : service.register("dev-" + name, name, true).id;
      await seedArchive(service.scoped(id));
    }
  }
  browser = await chromium.launch({ headless: true });
  await Promise.all(
    ["light", "dark"].map(async (colorScheme) => {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        colorScheme,
        timezoneId: env.TZ,
      });
      const page = await context.newPage();
      page.setDefaultTimeout(6000);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(base);
      async function shot(name, path, selector = "main") {
        if (path) await page.evaluate((p) => (location.hash = p), path);
        await page.locator(selector).first().waitFor();
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(105);
        await page.screenshot({
          path: dir + "/" + name + "-" + colorScheme + ".png",
          scale:
            ((homeOnly || miniAppOnly) && !artifactsOnly && !archiveOnly) ||
            name.startsWith("categories-")
              ? "css"
              : "device",
          animations: name === "done" ? "allow" : "disabled",
        });
        assert.deepEqual(errors, []);
      }
      if (miniAppOnly) {
        await miniAppReview(page, colorScheme, shot);
        assert.deepEqual(errors, []);
        await context.close();
        return;
      }
      if (!homeOnly && !categoriesOnly && !artifactsOnly && !archiveOnly)
        await shot("login", null, ".login");
      const u = await (
        await context.request.post(base + "/api/v1/dev/login", {
          data: { name: colorScheme },
        })
      ).json();
      const s = service.scoped(u.id);
      if (categoriesOnly || artifactsOnly || archiveOnly) {
        if (archiveOnly) await archiveReview(page, shot, s);
        else if (categoriesOnly) await categoryReview(page, s, shot);
        else await artifactReview(page, colorScheme, shot, s);
        assert.deepEqual(errors, []);
        await context.close();
        return;
      }
      const seed = async (body, kind, buffer) =>
        (await s.capture({ body, kind }, buffer)).item;
      const task = await seed("Reply to Jamie’s email 10 min");
      await seed("Water the plants");
      const later = await seed("Book a haircut");
      await s.patch(later.id, { action: "later" });
      const done = await seed("Pick up the dry cleaning", "task");
      await s.patch(done.id, { action: "done" });
      await seed("Wash the sheets");
      const cart = await seed(
        "Oat milk, Sourdough bread, Cherry tomatoes, Fresh basil, Lemons, Greek yogurt",
        "shopping",
      );
      for (const e of cart.entries.slice(-2))
        await s.patch(cart.id, { entry: e.id });
      const audio = await seed("", "note", tone());
      const photo = await seed("Sunset colors", "note", thumb);
      const snippet = await seed(
        "ChatGPT · Weekend ideas\n\n1. Pick a new neighborhood and walk without a map.\n\n2. Take a sketchbook to the botanical garden.\n\n3. Try a new flavor at the local ice cream shop.",
        "ai_snippet",
      );
      const video = await seed("https://youtu.be/abcdefghijk");
      const heard = await seed("Mum said the keys are under the blue pot");
      const contact = await seed(
        "Sam Rivera\n+1 312 555 0142\nsam@example.org",
      );
      const link = await seed("https://example.org/slow");
      const recipe = await seed(
        "Lemony basil pasta\nIngredients:\n200 g spaghetti\n1 lemon, zest and juice\n2 tbsp olive oil\nA handful of fresh basil\n40 g grated parmesan\nSteps:\nCook the pasta and save a cup of pasta water.\nToss with the lemon, olive oil and parmesan.\nFinish with torn basil.",
      );
      const note = await seed(
        "Little joys this week\n\nThe light in the kitchen at 7.\nA very good peach.\nThe sound of rain on the skylight.\n\nMore mornings like this, please.",
      );
      await s.patch(homeOnly ? recipe.id : note.id, { pinned: true });
      if (homeOnly) {
        await s.patch(heard.id, { archived: true });
        await s.patch(snippet.id, { archived: true });
        await page.goto(base + "/?review=1#inbox");
        await shot("inbox-categories", null, ".inbox .itemrow");
        assert.deepEqual(
          await page.locator(".chips button").evaluateAll((buttons) =>
            buttons.map((button) => {
              const copy = button.cloneNode(true);
              copy.querySelector("i")?.remove();
              return copy.textContent;
            }),
          ),
          [
            "All13",
            "Tasks5",
            "Shopping1",
            "Notes3",
            "Links1",
            "Recipes1",
            "Contacts1",
            "Heard0",
            "Videos1",
            "AI bits0",
            "Artifacts0",
            "Pinned1",
            "Archived2",
          ],
        );
        const titles = page.locator(".itemrow strong");
        assert.deepEqual((await titles.allTextContents()).slice(0, 3), [
          note.title,
          recipe.title,
          link.title,
        ]);
        await page.getByRole("button", { name: "Heard 0" }).click();
        await page.locator(".inbox .empty").waitFor();
        assert.equal(await titles.count(), 0);
        await page.getByRole("button", { name: "Notes 3" }).click();
        await titles.nth(2).waitFor();
        await page.locator(".itemrow").nth(3).waitFor({ state: "detached" });
        assert.deepEqual(await titles.allTextContents(), [
          note.title,
          photo.title,
          audio.title,
        ]);
        await titles.first().click();
        await page.locator("header .back").click();
        await page
          .locator('.chips [aria-pressed="true"]')
          .filter({ hasText: "Notes" })
          .waitFor();
        await page.getByRole("button", { name: "Pinned 1" }).click();
        await page.locator(".itemrow").nth(1).waitFor({ state: "detached" });
        assert.deepEqual(await titles.allTextContents(), [recipe.title]);
        await telegramMock(
          await context.newPage(),
          await s.items(),
          colorScheme,
        );
        assert.deepEqual(errors, []);
        await context.close();
        return;
      }
      await page.goto(
        base + "/auth/magic?token=" + service.issue(u.id, "magic"),
      );
      await shot("welcome", null, ".login");
      await page.getByRole("button", { name: "Open Noggin" }).click();
      await shot("now", "now", ".focus");
      await page.getByLabel("Capture", { exact: true }).click();
      await shot("capture", null, "dialog");
      await page.getByLabel("Close", { exact: true }).click();
      for (const p of ["pile", "inbox", "shopping", "todo", "settings", "find"])
        await shot(p, p, "main." + p);
      await page.getByRole("searchbox").fill("that pasta recipe");
      await shot("results", null, ".itemrow");
      for (const [key, x] of Object.entries({
        recipe,
        note,
        link,
        video,
        contact,
        task,
        heard,
        snippet,
        photo,
        voice: audio,
        "shopping-detail": cart,
      })) {
        await page.evaluate((p) => (location.hash = p), "item/" + x.id);
        await page.waitForTimeout(120);
        await shot(key, null, ".detailhead");
      }
      await page.locator(".detailhead button").click();
      await shot("change-kind", null, "dialog");
      await page.keyboard.press("Escape");
      await s.patch(task.id, { action: "stuck" });
      await shot("stuck", "now", ".steps");
      // Browser-level workflow checks after collecting the reference set.
      const click = (name) =>
        page.getByRole("button", { name, exact: true }).click();
      await click("Done");
      await page.getByText("You did it!").waitFor();
      await page.waitForTimeout(300);
      await shot("done", null, ".yay");
      await click("Undo");
      await page.locator(".steps").waitFor();
      await click("Capture");
      const box = page.getByLabel("Capture text");
      await box.fill("password: nope");
      await click("Save");
      await page.getByRole("alert").waitFor();
      await box.fill("Thinking of a new painting");
      await click("Save");
      await click("Fix");
      await page.locator(".kinds button").filter({ hasText: "Heard" }).click();
      await page.getByLabel("Inbox", { exact: true }).click();
      await page.getByText("Thinking of a new painting").click();
      const editor = page.getByLabel("Edit text");
      await editor.fill("A revised painting idea");
      await page.getByText("Changes saved").waitFor();
      assert.equal(
        (await s.items("revised"))[0].body,
        "A revised painting idea",
      );
      await page.getByLabel("Inbox", { exact: true }).click();
      await s.capture({ body: "An incoming thought" });
      await page.getByText("An incoming thought").waitFor();
      await click("Settings");
      const other = colorScheme === "light" ? "dark" : "light";
      await page.locator(".segment button").filter({ hasText: other }).click();
      await page.waitForSelector('html[data-theme="' + other + '"]');
      await page.emulateMedia({ colorScheme });
      s.settings({ theme: colorScheme });
      await categoryReview(page, s, shot);
      assert.deepEqual(errors, []);
      await context.close();
      console.log(colorScheme + " screenshots complete");
    }),
  );
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  service.close();
  rmSync(env.DATA_DIR, { recursive: true });
}
