# Noggin

Noggin was built with OpenAI Codex (model gpt-6.3-astra), which wrote the application code, design and tests. It is released under the [MIT License](LICENSE).

Noggin gives a small circle of friends a private inbox and a single task to focus on. Capture from the installable web app or message [@N0gginbot](https://t.me/N0gginbot). The username uses a zero. Its display name is **Noggin**.

<p>
<img src="screenshots-review/now-light.png" width="210" alt="One Thing with the daytime illustration">
<img src="screenshots-review/inbox-categories-dark.png" width="210" alt="Inbox at night with category counts">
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
- Tap **+** to paste, write, attach a photo, or record a voice note. Use **Fix** on a confirmation or the type selector in detail to correct a guess. An installed Android PWA can receive shared text, a link, a photo or audio. Open the installed app online once to activate its service worker.
- **Inbox** keeps the newest captures first. Tap a category at the top to filter by type. Pin favorites or archive anything. Open a note to edit it in place. In Telegram, reply to the saved message with replacement text or tap Edit for a copyable version.
- **Telegram Home** lists all nine categories in the same fixed order as the Inbox filters. Each shows its two newest captures or “· nothing yet” when empty. Counts exclude archived items and count each shopping list once. Tap a category to browse it, then **Back to home** to see all categories. The bot quietly pins Home after approval and sets it up for existing users on startup. Changes in either app refresh the message in place. Send `/home` to return to the overview and restore the pin.
- **Find** understands phrases like “Sam’s number”, “that pasta recipe” and “links from this week”. Local parsing and SQLite FTS5 work without a model.
- **Now** shows one task. **Stuck** offers tiny steps and a five-minute start. **Not now** rotates to another Next task or puts the last one into Later. Open **Task pile** to pick one or let Noggin choose. The to-do list and task pile share the same tasks.
- **Lists** includes shopping and to-do checklists. Recipes can send all ingredients to shopping. Clearing checked tasks archives them. Clearing groceries removes checked entries and archives fully checked captures. Changes offer temporary undo.
- **Settings** controls appearance, Telegram nudges, local quiet hours and timezone. Nudges default to off. For 1, 3 or 5 nudges, Noggin divides the awake interval into equal windows. Snooze requests a reminder in 30 minutes, deferred during quiet hours. Equal quiet times mean no quiet interval.

## Deploy with Docker Compose

1. Copy `.env.example` to `.env`. Set a permanent `SESSION_SECRET` using `openssl rand -hex 32`. Set `PUBLIC_BASE_URL` to the exact origin your friends will open, including scheme and nonstandard port. Use HTTPS for secure cookies, microphone access and installation outside localhost.
2. Run `docker compose up -d --build`. The default host binding is `127.0.0.1:8097`. Check `curl http://127.0.0.1:8097/healthz`. A local HTTP install directly on this port needs `PUBLIC_BASE_URL=http://localhost:8097`.
3. Proxy the origin root to that port. Disable response buffering for `/api/v1/events`, allow at least 21 MiB for multipart requests and omit query strings from access logs to protect login links. Use one running replica. The non-root process writes SQLite, its WAL and media to the named volume at `/data`. A replacement bind mount must be writable by UID 1000. Stop the service before copying the complete volume for a consistent backup.
4. The app and health check start with no keys. To enable sign-in, add the BotFather token for **@N0gginbot** to `TELEGRAM_BOT_TOKEN` and the admins’ numeric IDs to `ADMIN_TELEGRAM_IDS`. Apply environment changes with `docker compose up -d --force-recreate`. Telegram uses outbound long polling. It needs no webhook. Avoid running a second poller for this token.
5. Each admin should message the bot with `/start` first so Telegram can deliver approval requests. Admin IDs are automatically approved. Friends send `/start` in a private chat. Admins can approve or decline from the notification and manage access later with `/users`. Blocking revokes sessions. Removing an admin ID removes the role on restart. Use `/users` to block the account if needed.
6. With an HTTPS `PUBLIC_BASE_URL` (production uses `https://noggin.coolphill.com`), startup sets the default private-chat menu button and refreshes pinned Home cards. The Mini App opens at this origin. The browser button in `/login` carries a separate single-use, 15-minute magic link. Open it in the browser that will use Noggin. If a browser or installed PWA uses separate cookies, request a fresh link for it. On iOS, use Safari’s Add to Home Screen. On Android, use Chrome’s Install option.

Send messages directly or use `/start`, `/home`, `/now`, `/list`, `/shop`, `/todo`, `/find`, `/recent`, `/login`, `/settings`, `/help`. Telegram list cards update in place. Send `/shop` again to bring a list back to the bottom.

## Telegram Mini App

The default **Telegram** appearance follows the host’s light or dark mode and colors as they change. Light and Dark remain explicit overrides. Telegram’s Back button closes sheets and returns from detail views. Supported clients give haptic feedback on completion, ticks and saves.

Noggin loads [Telegram’s Mini App SDK](https://core.telegram.org/bots/webapps#initializing-mini-apps) only when it detects `TelegramWebviewProxy` or `tgWebAppData` in the launch fragment. The [official script](https://telegram.org/js/telegram-web-app.js?65) is vendored unchanged in `public/telegram-web-app.js` so the script policy stays same-origin and launches need no third-party script fetch. Its SHA-256 is `baa788a6f686f4238db1b82ce8e76470930af7411b18b521ebb95a2c1480a267`. Review upstream changes and update this digest when refreshing the file.

Telegram Web embeds the HTTPS app shell from `https://web.telegram.org`. Preserve the app’s CSP, Origin and Fetch Metadata headers through the reverse proxy. An extra frame denial policy or blocked third-party cookies can prevent Telegram Web sign-in. The browser link remains available in that case. See [authentication](docs/API.md#authentication) for cookie and launch-data checks.

## Configuration

See [`.env.example`](.env.example) for a ready-to-copy template.


| Variable | Default | Purpose |
| --- | --- | --- |
| PUBLIC_BASE_URL | http://localhost:8080 | Mini App launch URL (HTTPS), magic links, cookie security and browser origin checks |
| SESSION_SECRET | Random at startup | HMAC key for tokens. Changing it invalidates sessions |
| TELEGRAM_BOT_TOKEN | Empty | Enables long polling and verifies Mini App sign-ins |
| ADMIN_TELEGRAM_IDS | Empty | Comma-separated numeric IDs |
| AI_BASE_URL | https://api.openai.com/v1 | OpenAI-compatible base including version |
| AI_API_KEY | Empty | Enables model-assisted sorting, steps and search |
| AI_MODEL | gpt-4o-mini | Chat model with JSON mode |
| AI_REASONING_EFFORT | Empty | Leave unset or blank to use the model default. Otherwise Noggin sends this value as `reasoning_effort`. For `gpt-6.2-sol`, use `low`, `medium`, `high` or `xhigh`. Use `none` only with models that support it. |
| AI_TRANSCRIBE_MODEL | Empty | Enable audio transcription with a model and API key |
| AI_MONTHLY_BUDGET_USD | 5 | Shared estimated spend ceiling per UTC month. Zero disables paid calls |
| AI_USD_PER_MILLION | 1 | Estimated blended chat price per million tokens |
| PASSWORD_MANAGER_HINT | a password manager is the safe place for that. | End of the credential warning, optionally including a URL |
| PORT | 8080 | Container or local service port |
| DATA_DIR | ./data | SQLite and uploads. Compose sets /data |
| TZ | UTC | Default IANA timezone. Example file uses America/Chicago |
| DEV_LOGIN | 0 | Set exactly 1 for local testing only |
| BIND_ADDR | 127.0.0.1 | Compose host interface |
| HOST_PORT | 8097 | Compose published port |

## Data and limitations

One Node process serves the React PWA, [JSON API](docs/API.md), SSE and Telegram. Both interfaces use the same user-scoped service. Login tokens are stored as hashes. Private media is served through authenticated endpoints. Deleted items stay recoverable for ten minutes. Noggin removes unreferenced uploads when Undo expires or is used. It also checks for orphaned uploads at startup and every ten minutes. The database and files are unencrypted on disk. Protect the volume and backups.

Noggin checks text, captions, edits, search terms and available transcripts for likely credentials before saving them. It rejects labels with values, likely API keys, bearer tokens, and suspicious strings near usernames. “Password reset email from bank” is an ordinary reminder and is allowed. The detector can miss secrets or flag innocent text. Photos have no OCR, and untranscribed audio cannot be scanned. Never send credentials. Telegram receives messages before the bot can request deletion.

Without a key the app uses English heuristics. With a key it sends eligible text and search terms to the configured provider. Audio is sent only with a transcription model. The monthly estimate uses the configured token rate plus $0.006 per estimated audio minute at 240 KB/minute. Usage can differ from invoices. In-flight requests may exceed the cap. Noggin switches to local rules at the limit and attempts one Telegram alert to admins per month. Set a provider-side spending limit for billing enforcement.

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

Run `npm run screenshots -- --home` to check Inbox ordering and category filtering, then save 390 × 844 Inbox screenshots and Telegram Home mockups at 1× scale.

Run `npm run screenshots -- --miniapp` to exercise the vendored SDK with a simulated Telegram bridge and signed demo launches. It checks auto-login, navigation, haptics, theme changes and viewport handling, then saves [light](screenshots-review/miniapp-light.png) and [dark](screenshots-review/miniapp-dark.png) previews at 390 × 844.

Nunito and Fraunces are bundled locally via Fontsource. The character and scenery are SVG components. Regenerate PWA icons after artwork changes with `npx tsx scripts/icons.jsx`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the branch and pull-request workflow.
