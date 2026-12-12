# SPEC — "Capture everything" app for people with ADHD (v1)

You (Codex) are the sole developer. Build the whole thing in this repo. The product is called **Noggin** (Telegram bot username: @N0gginbot — with a zero; link t.me/N0gginbot; display name "Noggin"). Use this name throughout branding, the web app, PWA manifest, README and all bot copy. Do not invent another name.

## 0. Who it's for
A small group of friends with ADHD (5–30 users), hosted on one home server. Their stuff is scattered: links, shopping lists, recipes, phone numbers, things they were told over the phone / IRL, videos, todo lists, AI output, little texts they keep editing. The product is ONE place to throw anything, with zero sorting effort, plus a calm "One Thing" mode for tasks.

Principles: capture in < 3 seconds; never make the user organise; one focus per screen; no guilt (no streaks, no overdue red, no shame copy); forgiving (everything undoable, AI guesses fixable in one tap).

## 1. Architecture
- ONE backend holds all data and logic. TWO front ends with feature parity:
  1. A web app — installable PWA (manifest, icons, service worker, iOS meta tags), mobile-first, works great on iPhone Safari + Android Chrome, still nice on desktop.
  2. A Telegram bot that can do EVERYTHING the web app can, as text + inline keyboards.
- Both front ends call the same service layer. Changes in either appear in the other instantly (web app gets live updates via SSE or WebSocket from the backend; bot list messages get re-rendered on change where practical).
- Clean, versioned JSON API (/api/v1/...) with bearer/session auth, so a future Expo iOS app can use it. Document endpoints in docs/API.md.
- Stack is your choice but must be simple to self-host: ONE Docker image (multi-stage), a docker-compose.yml, SQLite on a mounted volume (/data), uploads stored under /data, health endpoint GET /healthz → 200 {"ok":true,...}. Telegram via long polling (no webhook, no public URL needed). Config from environment only (.env.example committed, real .env never committed; .gitignore it). No secrets in git, never log secrets/tokens.
- The container must start and serve the web app even when TELEGRAM_BOT_TOKEN and AI keys are absent (bot simply disabled with a clear log line). When the token is added and the container restarted, the bot starts.
- Do NOT name any directory you want kept dist, build, out, target or coverage at the repo top level (generated output inside the Docker image / gitignored is fine).

## 2. Data model (suggested)
users (telegram_id, name, status: pending|approved|blocked, is_admin, settings json: theme, nudges per day, quiet hours, timezone), sessions / magic-link tokens (single-use, short expiry, hashed), items (id, user_id, kind, title, body, url, meta json, pinned, archived, created/updated), list entries (shopping & todo, checked flag, order), tasks (state now|next|later|done, estimate minutes, started_at, steps json), attachments (photo, audio files), ai_usage (month, tokens, est cost), audit of AI decisions (so "fix" can retrain heuristics later — optional).
Full-text search: SQLite FTS5.

## 3. Capture
Accept: plain text, links (fetch title/description/OG image server-side with timeouts & size limits, SSRF-safe: block private/loopback IPs), forwarded Telegram messages, photos/screenshots (store file; OCR not required in v1), voice notes (store audio; transcription is a pluggable step used only if an AI key/transcription endpoint is configured — otherwise item says "voice note, not transcribed yet" and is playable in the app).
Web capture: one big always-reachable capture box (text, paste, image upload, voice record via MediaRecorder). Also a PWA share target (Web Share Target API) so Android can share into it.

## 4. AI auto-sorting
Each captured item is classified into exactly one kind:
link · video (YouTube/TikTok/Instagram reels/etc.) · shopping (→ added as entries to the user's running shopping list; "milk, eggs and bread" = 3 entries) · recipe (ingredients + steps extracted; "add ingredients to shopping list" button) · contact (name + phone/email → contact card, tap-to-call / copy) · task (→ task pile, with a time estimate) · ai_snippet (pasted output from ChatGPT etc.) · note (editable text) · heard (an "I was told IRL / on the phone" memo, e.g. "Mum said the boiler guy comes Tuesday").
- Show what it decided ("🛒 Added oat milk to Shopping") with one-tap fix buttons to change kind.
- AI provider pluggable via OpenAI-compatible env: AI_BASE_URL, AI_API_KEY, AI_MODEL (and optional AI_TRANSCRIBE_MODEL). Use JSON-mode/structured output, strict validation, timeouts, retries with fallback to heuristics.
- With NO key, everything must still work using a good heuristic classifier (regexes for URLs/video hosts/phone numbers/emails, keyword lists for shopping & tasks, "X said…" for heard, ingredient patterns for recipes, splitting of comma/"and" lists). Write unit tests for the heuristics.
- Monthly spend cap: AI_MONTHLY_BUDGET_USD (default 5). Track estimated cost; when exceeded, fall back to heuristics and tell the admin once.

## 5. Find
Plain-language find: "Sam's number", "that pasta recipe", "links from this week", "what's on my shopping list". Implement: FTS5 full-text search + a lightweight query parser (kind words, time phrases like today/this week/last month, possessives) that works without AI; if AI is available, use it to turn the question into a structured query (never raw SQL from the model). Results ranked, scoped to the user.

## 6. One Thing (tasks)
- Now view: exactly ONE task, big text, a gently shrinking time bar (based on estimate), buttons Done / Stuck / Not now.
- Stuck: break the task into 3–5 tiny steps (first one almost silly: "open the laptop"); heuristic templates when no AI. Starts a 5-minute "just start" timer; when it ends: "Keep going?" — no failure state.
- Not now: back to the pile, next task comes up. No overdue, no red.
- Next and Later hidden behind a tap. User can pick, or "you choose" (simple scoring: short tasks first, time of day).
- Done: a satisfying, delightful moment (animation + haptic via navigator.vibrate where supported). Optional "you did N things today", never streaks.
- Optional gentle nudges (Telegram), frequency set per user (off / 1 / 3 / 5 per day), respect quiet hours + timezone. Nudges have inline Done/Stuck/Snooze buttons.

## 7. Lists
Shopping and todo lists with checkboxes in the app (swipe or tap, reorder optional, "clear ticked"). In Telegram a list is ONE message with inline tick buttons that edits itself in place (editMessageText/editMessageReplyMarkup) — never a flood of messages. Re-sending /shop moves the live list to the bottom (delete old message if possible, else just edit).

## 8. Editable texts
Notes/texts are editable. Web: inline editing with autosave + one-tap copy. Telegram: reply to the bot's message about a saved note with new text → replaces it (confirm with undo); "✏️ Edit" button sends the current text back in a copyable form (monospace / easy to long-press copy) and tells the user "send the new version as a reply".

## 9. Passwords & secrets — never stored
Detect likely passwords/credentials (e.g. "password:", "pw", "pin", API-key/token shapes, high-entropy strings next to a username/email, "login for X is …"). Bot: delete the user's message (deleteMessage) and reply gently: "🔐 That looks like a password, so I didn't keep it — a password manager is the safe place for that." Web: refuse to save with a gentle inline explanation. Never write such content to the DB or logs. Make the message configurable via PASSWORD_MANAGER_HINT (e.g. later a Vaultwarden URL). Tests required (both positive and false-positive cases like "password reset email from bank" which is fine to store? — decide sensibly and document).

## 10. Auth & multi-user
- Login rides on Telegram. /start → user created as pending → admin(s) (ADMIN_TELEGRAM_IDS env, comma separated) get a message with Approve / Decline buttons → on approve, user gets welcome + onboarding.
- /login (and a button) sends a one-tap magic login link: PUBLIC_BASE_URL + /auth/magic?token=… (single use, 15 min expiry, stored hashed). Session cookie: httpOnly, SameSite=Lax, Secure when PUBLIC_BASE_URL is https. No passwords anywhere.
- Optional dev login (DEV_LOGIN=1 only) for local testing/screenshots; disabled by default.
- Strict per-user isolation: every query is scoped by user_id in the service/repository layer (no unscoped helpers). Write tests that prove user A can't read/update/delete/search/list/attachment-download user B's data via the API AND via bot handlers.
- Admin commands in the bot: /users (list, approve, block).

## 11. Telegram bot UX — must be EXTREMELY functional and intuitive
- Natural language first: anything sent = capture, unless it's clearly a question/command ("what's on my shopping list", "Sam's number", "find pasta", "what should I do now"). Commands as backup: /start /now /list /shop /todo /find /recent /login /settings /help (+ /users for admins). Register commands with setMyCommands.
- Inline keyboards everywhere; short friendly replies with emoji type markers (🔗 link, 🎬 video, 🛒 shopping, 🍝 recipe, 📞 contact, ✅ task, 🤖 ai snippet, 📝 note, 👂 heard).
- Clean up clutter: edit messages instead of sending new ones (e.g. the confirmation updates when you tap a fix button; the Now card updates in place).
- Onboarding /start flow (3 short steps, with buttons): what it does, try sending something, open the app.
- Handle errors kindly; never dump stack traces.
- Write handler tests with a mocked Telegram API.

## 12. WEB DESIGN — THE TOP PRIORITY
It must be absolutely beautiful, calm, modern and DISTINCTIVE — not a generic Tailwind/shadcn template look. Think a crafted indie app: a considered colour palette (soft, warm, slightly playful), a characterful typeface pairing (self-host fonts in the image; no external CDN at runtime), generous spacing, big tap targets (≥ 48px), low clutter, one focus per screen.
- Dark and light themes (follow system, toggle in settings), both equally polished.
- Smooth micro-animations (respect prefers-reduced-motion), a genuinely satisfying "done" moment.
- Screens: Login (incl. "open the bot to log in" state and magic-link landing), Now (One Thing), Inbox (everything, newest first, type-iconed cards, filter chips), Capture sheet, Shopping list, Todo list, Item detail (per kind: link preview, video embed/thumbnail, recipe with ingredients, contact card, note editor, voice player), Find, Settings (theme, nudges, quiet hours, timezone, connect Telegram info).
- Bottom navigation on mobile, safe-area insets, iOS standalone PWA polish (status bar, no rubber-band weirdness, splash/icon).
- Accessibility: good contrast, labels, focus states.
- YOU MUST ITERATE ON THE DESIGN: use Playwright (headless Chromium) to screenshot every main screen at a mobile viewport (390×844, deviceScaleFactor 2) in light and dark, look at the screenshots, critique them honestly, and polish. Repeat at least 2–3 rounds. Provide a script `npm run screenshots` (or similar) that seeds demo data (with DEV_LOGIN) and writes PNGs to ./screenshots-review/ (Now, Inbox, Shopping, Item detail, Login, plus others).

## 13. Quality
- Tests: unit (classifier, password detector, query parser), integration (API incl. isolation), bot handler tests. `npm test` (or equivalent) must pass.
- README.md: product name, features, local dev, env vars table, docker deploy, how to add the bot token, admin approval flow.
- .env.example with every variable documented: TELEGRAM_BOT_TOKEN, ADMIN_TELEGRAM_IDS, PUBLIC_BASE_URL, SESSION_SECRET, AI_BASE_URL, AI_API_KEY, AI_MODEL, AI_TRANSCRIBE_MODEL, AI_MONTHLY_BUDGET_USD, PASSWORD_MANAGER_HINT, PORT, DATA_DIR, TZ, DEV_LOGIN, etc.
- Docker: non-root user, small image, HEALTHCHECK, volume /data, listens on PORT (default 8080). docker-compose.yml with env_file: .env, restart: unless-stopped, and port binding left configurable (e.g. "${BIND_ADDR:-127.0.0.1}:${HOST_PORT:-8097}:8080").
- Commit your work to git in sensible commits.
