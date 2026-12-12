# Noggin

Noggin was built with OpenAI Codex (model gpt-6.3-astra), which wrote the application code, design and tests. It is released under the [MIT License](LICENSE).

Noggin gives a small circle of friends a private inbox and a single task to focus on. Capture from the installable web app or message [@N0gginbot](https://t.me/N0gginbot). The username uses a zero. Its display name is **Noggin**.

<p>
<img src="screenshots-review/now-light.png" width="210" alt="One Thing with the daytime illustration">
<img src="screenshots-review/categories-inbox-dark.png" width="210" alt="Inbox at night with category counts">
<img src="screenshots-review/shopping-light.png" width="210" alt="Shopping list">
</p>

## Run locally

Use Node 24 and npm. From the repository root, run

```sh
export npm_config_cache="$PWD/.npm-cache"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.pw-browsers"
npm ci
cp .env.example .env
TELEGRAM_BOT_TOKEN= AI_API_KEY= DEV_LOGIN=1 npm run dev
```

Open [the local demo](http://localhost:8080/?dev=1). It starts empty. Try “Call Sam”, “milk, eggs and bread”, and “Mum said the keys are under the blue pot”. **Keep DEV_LOGIN off on shared servers.** It permits unauthenticated access to named demo accounts. The service listens on all interfaces, so only enable it on a private development machine.

`npm run dev` builds the frontend and starts the server. After client changes, rebuild with `npm run build`. Use `npm start` to run an existing build. Node reads an optional local `.env` and gives exported variables precedence.

## Use Noggin

- **Open Noggin** in the bot menu, pinned Home or `/login` launches the Telegram Mini App. After approval, you sign in automatically. New friends should send `/start` to the bot and wait for an admin. To sign in separately in a browser or PWA, use **Open in browser ↗** from `/login`.
- Tap **+** to paste, write, attach a photo, or record a voice note. Use **Move** on a confirmation or the type selector in detail to correct a guess. An installed Android PWA can receive shared text, a link, a photo or audio. Open the installed app online once to activate its service worker.
- Type or say “Things to do today: call Sam at 5, water the plants and pay rent” to save three tasks at once. You can also put each task on its own line. **Undo** removes the whole group. If you changed a task, undo that change first. With transcription enabled, you can play the same recording from any of the tasks.
- **Inbox** keeps the newest captures first. Tap a category to see its subcategories, then tap a subcategory to narrow the list. Tap the same subcategory again to clear it. Use **Move** on a save confirmation or item to change where it lives. Pin favorites or archive anything. Open a note to edit it in place. In Telegram, reply to the saved message with replacement text or tap Edit for a copyable version.
- **Telegram Home** follows your Inbox category order, including empty categories. It shows counts, up to two recent captures and a compact breakdown by subcategory. Each shopping capture counts once. Large collections get shorter previews or summary counts and pages of 12 category buttons. Tap a category to browse, then **Back to home** to return. The bot quietly pins Home after approval, syncs Home on startup and refreshes the message when either interface changes. Send `/home` to restore the pin.
- **🧩 Artifacts** are private, interactive items. Make a checklist, tracker, comparison table, timed routine, packing list, note card or poll. A poll is just for you. Vote or let Noggin pick for you.
- **Find** understands phrases like “Sam’s number”, “that pasta recipe” and “links from this week”. Local parsing and SQLite FTS5 work without a model.
- **Now** shows one task. **Stuck** offers tiny steps and a five-minute start. **Not now** rotates to another Next task or puts the last one into Later. Open **Task pile** to pick one or let Noggin choose. The to-do list and task pile share the same tasks.
- **Lists** includes shopping and to-do checklists. Recipes can send all ingredients to shopping. Clearing checked tasks archives them. Clearing groceries removes checked entries and archives fully checked captures. Changes offer temporary undo.
- **Settings** controls appearance, Telegram nudges, local quiet hours and timezone. Nudges default to off. For 1, 3 or 5 nudges, Noggin divides the awake interval into equal windows. Snooze requests a reminder in 30 minutes, deferred during quiet hours. Equal quiet times mean no quiet interval.

### Auto-archive

In **Settings → Auto-archive** or Telegram `/settings`, choose **Never** (the default), **1, 3, 7, 14 or 28 days**. Noggin quietly moves older items out of your Inbox, Home and lists. Everything stays saved and searchable. **Find** and `/find` mark archived results and offer **Restore**.

Choosing a new age checks your items straight away. You’ll see how many moved, even if it’s zero. Tap **Undo** to bring back just that batch and keep the setting. Noggin checks again at startup and every 30 minutes, counting from the last change or the original capture if you haven’t changed it. **Never** stops future checks.

Unfinished tasks, unticked shopping and pinned things are never archived. A shopping capture stays together until every entry is ticked. Checklists and packing lists with unticked entries, running routines and artifacts pinned in Telegram stay put too. Use **Unpin** on the live artifact to release its pin.

Open **View archive** in Settings, **Archived** in Inbox or `/archive` in Telegram. Restore one item or confirm **Restore all** to bring back everything, including manual archives and captures archived by **Clear ticked**. Choose **Restore all auto-archived** to leave those alone. Restored items keep their categories, ticks, progress and pins. Their age starts over. Older archives from before this feature count as manual.

### Make an artifact

Open **Inbox → Artifacts → New artifact** or send `/make` (also `/artifact`) to pick a type. Give it a title and optional items separated by commas or new lines. Try `/make Moving house: boxes, book van, change address` for a checklist. For a routine, try “Morning: stretch 2 min, breathe 30 sec”. These work without an AI key.

Tap **Describe it** or send “make a habit tracker for water, stretching and reading and pin it” in chat. With AI enabled, Noggin asks the configured provider for plain data and checks it against a fixed set of widgets. If the model is unavailable, over budget or returns invalid data twice, Noggin makes a simple checklist and lets you know.

With transcription enabled (`AI_API_KEY` and `AI_TRANSCRIBE_MODEL`), send a voice note or audio file saying “make me a checklist for moving house and pin it”. Noggin saves just the artifact and pins its live Telegram message alongside Home. It doesn’t store a second note or the recording for these requests. Other recordings stay attached to ordinary captures, even when transcription is unavailable or fails. Media captions don’t trigger automatic artifact creation.

Reply to the live Telegram message with “add book van”, “tick boxes”, “remove boxes”, “add a section Kitchen” or “rename to Big Move”. You can also say “add book van to the moving list”. Tap **Edit** in the app for the same instructions. Changes sync both ways and offer Undo. Pin several artifacts alongside Home. With HTTPS, **Open ↗** takes you straight to the artifact in the Mini App. The app counts down live during timed steps. Tap **↻** in chat to see how much time is left.

## Categories and subcategories

Open **Settings → Categories** in the web app or Mini App, or send **`/categories`** in Telegram. Add a category, choose its type, and give it a name, an emoji and a colour. Tap an existing category to edit it, add examples for sorting or create a subcategory. Use the arrows to change the order. Each account has room for 40 categories including the ten built-ins, with up to 12 subcategories each. Hidden entries still count.

**Type and location are separate.** The item's `kind` controls how Noggin handles it. For example, a task in a custom Work category still appears in Now and the to-do list. A category has one fixed kind, shared by its subcategories. Moving within that kind preserves details such as shopping ticks. Moving to a different kind rebuilds details from the original text and can reset checklists or task progress. Artifacts move only between categories of type Artifacts, preserving their widgets and progress. Use **Undo** to reverse the move.

**Hide** removes a branch from category filters, Move and Home. Its captures remain accessible in All and Find, and lists still work. Restore it in the manager. You can rename or hide built-ins. Deleting a custom subcategory moves its captures to the parent. Deleting a custom category removes its subcategories and moves all their captures to the built-in category for that kind. Both interfaces ask for confirmation. Undo is available for ten minutes unless a newer change conflicts.

### Telegram shortcuts

| Send                                                                | Result                                                          |
| ------------------------------------------------------------------- | --------------------------------------------------------------- |
| `/categories` or `what categories do I have?`                       | Open the manager, including hidden categories                   |
| `/newcategory`                                                      | Choose a type and reply with a name                             |
| `/newcategory Gift ideas 🎁` or `make a category called Gift ideas` | Create a Notes category                                         |
| `add subcategory Dinners to Recipes`                                | Create a subcategory with the parent’s type                     |
| `rename category Gift ideas to Presents`                            | Change a name without moving items                              |
| `hide Presents` or `restore Presents`                               | Hide or show a category                                         |
| `delete category Presents`                                          | Preview the destination and confirm or cancel                   |
| `/move` or the **Move** button                                      | Pick a category and optionally a subcategory                    |
| `move this to Recipes › Dinners` or `/move Recipes > Dinners`       | Move the item you reply to, or the last item the bot showed you |

Use the full path for a subcategory. Names match without regard to case. Send commands as standalone messages. A reply to a saved item normally edits it, with an explicit move taking precedence. Forwarded text and media captions skip category commands.

### Sorting and upgrades

Without an AI key, Noggin matches words and common English plurals in visible names and sorting examples within the detected kind. With AI enabled, classification can send that account’s visible category and subcategory names, IDs, kinds and shortened examples to the configured provider. The category data is limited to 24 rows and 4 KiB in display order. Noggin accepts only an offered path of the same kind with confidence of at least 0.75. Missing, unknown or low-confidence choices use the built-in category. If the provider is unavailable, local rules take over. Keep sensitive information out of names and examples.

Back up the stopped service’s data volume before upgrading. Startup creates `category_config` if missing, including on an empty database. Existing accounts keep their category settings and gain Artifacts. Older captures use their kind as their category on read. Startup leaves item documents, search indexes and existing Undo records in place. No backfill or manual migration is required. See the [category API](docs/API.md#categories).

## Deploy with Docker Compose

1. Copy `.env.example` to `.env`. Set a permanent `SESSION_SECRET` using `openssl rand -hex 32`. Set `PUBLIC_BASE_URL` to the exact origin your friends will open, including scheme and nonstandard port. Use HTTPS for secure cookies, microphone access and installation outside localhost.
2. Run `docker compose up -d --build`. The default host binding is `127.0.0.1:8097`. Check `curl http://127.0.0.1:8097/healthz`. A local HTTP install directly on this port needs `PUBLIC_BASE_URL=http://localhost:8097`.
3. Proxy the origin root to that port. Disable response buffering for `/api/v1/events`, allow at least 21 MiB for multipart requests and omit query strings from access logs to protect login links. Use one running replica. The non-root process writes SQLite, its WAL and media to the named volume at `/data`. A replacement bind mount must be writable by UID 1000. Stop the service before copying the complete volume for a consistent backup.
4. The app and health check start with no keys. To enable sign-in, add the BotFather token for **@N0gginbot** to `TELEGRAM_BOT_TOKEN` and the admins’ numeric IDs to `ADMIN_TELEGRAM_IDS`. Apply environment changes with `docker compose up -d --force-recreate`. Telegram uses outbound long polling. It needs no webhook. Avoid running a second poller for this token.
5. Each admin should message the bot with `/start` first so Telegram can deliver approval requests. Admin IDs are automatically approved. Friends send `/start` in a private chat. Admins can approve or decline from the notification and manage access later with `/users`. Blocking revokes sessions. Removing an admin ID removes the role on restart. Use `/users` to block the account if needed.
6. With an HTTPS `PUBLIC_BASE_URL` (production uses `https://noggin.coolphill.com`), startup sets the default private-chat menu button and refreshes pinned Home cards. The Mini App opens at this origin. The browser button in `/login` carries a separate single-use, 15-minute magic link. Open it in the browser that will use Noggin. If a browser or installed PWA uses separate cookies, request a fresh link for it. On iOS, use Safari’s Add to Home Screen. On Android, use Chrome’s Install option.

Send messages directly or use `/start`, `/home`, `/now`, `/list`, `/shop`, `/todo`, `/make`, `/artifact`, `/find`, `/recent`, `/archive`, `/categories`, `/newcategory`, `/move`, `/login`, `/settings`, `/help`. Telegram list cards update in place. Send `/shop` again to bring a list back to the bottom.

## Telegram Mini App

The default **Telegram** appearance follows the host’s light or dark mode and colors as they change. Light and Dark remain explicit overrides. Telegram’s Back button closes sheets and returns from detail views. Supported clients give haptic feedback on completion, ticks and saves.

Noggin loads [Telegram’s Mini App SDK](https://core.telegram.org/bots/webapps#initializing-mini-apps) only when it detects `TelegramWebviewProxy` or `tgWebAppData` in the launch fragment. The [official script](https://telegram.org/js/telegram-web-app.js?65) is vendored unchanged in `public/telegram-web-app.js` so the script policy stays same-origin and launches need no third-party script fetch. Its SHA-256 is `baa788a6f686f4238db1b82ce8e76470930af7411b18b521ebb95a2c1480a267`. Review upstream changes and update this digest when refreshing the file.

Telegram Web embeds the HTTPS app shell from `https://web.telegram.org`. Preserve the app’s CSP, Origin and Fetch Metadata headers through the reverse proxy. An extra frame denial policy or blocked third-party cookies can prevent Telegram Web sign-in. The browser link remains available in that case. See [authentication](docs/API.md#authentication) for cookie and launch-data checks.

## Configuration

See [`.env.example`](.env.example) for a ready-to-copy template.

| Variable              | Default                                        | Purpose                                                                                                                                                                                                         |
| --------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PUBLIC_BASE_URL       | http://localhost:8080                          | Mini App launch URL (HTTPS), magic links, cookie security and browser origin checks                                                                                                                             |
| SESSION_SECRET        | Random at startup                              | HMAC key for tokens. Changing it invalidates sessions                                                                                                                                                           |
| TELEGRAM_BOT_TOKEN    | Empty                                          | Enables long polling and verifies Mini App sign-ins                                                                                                                                                             |
| ADMIN_TELEGRAM_IDS    | Empty                                          | Comma-separated numeric IDs                                                                                                                                                                                     |
| AI_BASE_URL           | https://api.openai.com/v1                      | OpenAI-compatible base including version                                                                                                                                                                        |
| AI_API_KEY            | Empty                                          | Enables model-assisted sorting, steps, search and artifacts                                                                                                                                                     |
| AI_MODEL              | gpt-4o-mini                                    | Chat model with JSON mode                                                                                                                                                                                       |
| AI_REASONING_EFFORT   | Empty                                          | Leave unset or blank to use the model default. Otherwise Noggin sends this value as `reasoning_effort`. For `gpt-6.2-sol`, use `low`, `medium`, `high` or `xhigh`. Use `none` only with models that support it. |
| AI_TRANSCRIBE_MODEL   | Empty                                          | Enable audio transcription with a model and API key                                                                                                                                                             |
| AI_MONTHLY_BUDGET_USD | 5                                              | Shared estimated spend ceiling per UTC month. Zero disables paid calls                                                                                                                                          |
| AI_USD_PER_MILLION    | 1                                              | Estimated blended chat price per million tokens                                                                                                                                                                 |
| PASSWORD_MANAGER_HINT | a password manager is the safe place for that. | End of the credential warning, optionally including a URL                                                                                                                                                       |
| PORT                  | 8080                                           | Container or local service port                                                                                                                                                                                 |
| DATA_DIR              | ./data                                         | SQLite and uploads. Compose sets /data                                                                                                                                                                          |
| TZ                    | UTC                                            | Default IANA timezone. Example file uses America/Chicago                                                                                                                                                        |
| DEV_LOGIN             | 0                                              | Set exactly 1 for local testing only                                                                                                                                                                            |
| BIND_ADDR             | 127.0.0.1                                      | Compose host interface                                                                                                                                                                                          |
| HOST_PORT             | 8097                                           | Compose published port                                                                                                                                                                                          |

## Data and limitations

One Node process serves the React PWA, [JSON API](docs/API.md), SSE and Telegram. Both interfaces use the same user-scoped service. Login tokens are stored as hashes. Private media is served through authenticated endpoints. Deleted items stay recoverable for ten minutes. Noggin removes unreferenced uploads when Undo expires or is used. It also checks for orphaned uploads at startup and every ten minutes. The database and files are unencrypted on disk. Protect the volume and backups.

Noggin checks category names and examples, text, captions, edits, search terms and available transcripts for likely credentials before saving them. It rejects labels with values, likely API keys, bearer tokens, and suspicious strings near usernames. “Password reset email from bank” is an ordinary reminder and is allowed. The detector can miss secrets or flag innocent text. Photos have no OCR, and untranscribed audio cannot be scanned. Never send credentials. Telegram receives messages before the bot can request deletion.

Without a key the app uses English heuristics. With a key it sends eligible text and search terms to the configured provider. For artifacts, this includes descriptions and, for edit instructions, the current widget and the requested change. Type selection and direct controls work locally. Audio is sent only with a transcription model. The monthly estimate uses the configured token rate plus $0.006 per estimated audio minute at 240 KB/minute. Usage can differ from invoices. In-flight requests may exceed the cap. Noggin switches to local rules at the limit and attempts one Telegram alert to admins per month. Set a provider-side spending limit for billing enforcement.

Link previews contact public websites, validate each destination and redirect, pin DNS resolutions and cap downloads at 1 MiB each. Missing metadata falls back to the original link. Playback depends on browser codec support. The app requires a connection. The service worker keeps incoming shares temporarily in memory and does not cache private data.

## Verification

```sh
npm test
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.pw-browsers"
export npm_config_cache="$PWD/.npm-cache"
npx playwright install chromium --only-shell
npm run screenshots
```

Tests use temporary databases, mocked Telegram and AI calls, and real HTTP requests. The screenshot script builds the UI, starts a disposable localhost instance with dev login, seeds two accounts and exercises editing, credential rejection, correction, undo, live updates and theme switching. It writes [light and dark PNGs](screenshots-review/) at 390 × 844 CSS pixels and 2× scale. Preview art and audio in the demo are local fixtures. See [design review](docs/REVIEW.md).

Run `npm run screenshots -- --categories` to exercise category management, filtering, moving and Undo. It saves the manager, editor, Inbox and picker as `screenshots-review/categories-{list,edit,inbox,picker}-{light,dark}.png` at 390 × 844 pixels.

Run `npm run screenshots -- --home` to check Inbox ordering and category filtering, then save 390 × 844 Inbox screenshots and Telegram Home mockups at 1× scale.

Run `npm run screenshots -- --miniapp` to exercise the vendored SDK with a simulated Telegram bridge and signed demo launches. It checks auto-login, navigation, haptics, theme changes and viewport handling, then saves [light](screenshots-review/miniapp-light.png) and [dark](screenshots-review/miniapp-dark.png) previews at 390 × 844.

Run `npm run screenshots -- --autoarchive` and `npm run screenshots -- --autoarchive --miniapp` to check Settings, batch Undo, Archive and restoring from Find. Both save light and dark `autoarchive-*.png` previews at 390 × 844 and 2×.

Run `npm run screenshots -- --artifacts` and `npm run screenshots -- --artifacts --miniapp` for the [artifact list](screenshots-review/artifact-list-light.png), creation sheet and five detail views in both themes at 2×.

Nunito and Fraunces are bundled locally via Fontsource. The character and scenery are SVG components. Regenerate PWA icons after artwork changes with `npx tsx scripts/icons.jsx`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the branch and pull-request workflow.
