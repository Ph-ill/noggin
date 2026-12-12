import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { once } from "node:events";
import sharp from "sharp";
import { createService } from "../server/service.js";
import { createApp } from "../server/http.js";
import assert from "node:assert/strict";
process.env.PLAYWRIGHT_BROWSERS_PATH ||= resolve(".pw-browsers");
const { chromium } = await import("playwright");
const dir = "screenshots-review";
mkdirSync(dir, { recursive: true });
const env = {
  DATA_DIR: mkdtempSync(tmpdir() + "/noggin-review-"),
  DEV_LOGIN: "1",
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
const service = createService(env, {
  created: (i) => created + 25 * 60000 * i,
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
          animations: name === "done" ? "allow" : "disabled",
        });
        assert.deepEqual(errors, []);
      }
      await shot("login", null, ".login");
      const u = await (
        await context.request.post(base + "/api/v1/dev/login", {
          data: { name: colorScheme },
        })
      ).json();
      const s = service.scoped(u.id);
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
      await s.patch(note.id, { pinned: true });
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
