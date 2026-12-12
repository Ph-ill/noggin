# Noggin API v1

Use the same origin as the web app. All routes below are relative to `/api/v1` except those explicitly listed outside the prefix. Send JSON objects with `Content-Type: application/json` unless uploading a file. Dates on items are Unix milliseconds. IDs are opaque strings. Clients should ignore unknown response fields.

## Authentication

The Mini App uses signed launch data. For browser and native sign-in, Telegram `/login` also issues a single-use magic token valid for 15 minutes.

- **Telegram Mini App** sends `POST /auth/telegram` with `{"initData":"<raw Telegram.WebApp.initData string>"}`. Pass the entire query string unchanged in JSON. A successful response returns the same user object as `GET /me` and sets the 30-day HTTP-only `noggin` session cookie at path `/`. With an HTTPS `PUBLIC_BASE_URL` this cookie uses `SameSite=None; Secure` for embedded clients. Local HTTP uses `SameSite=Lax` without Secure.
- A browser opens `GET /auth/magic?token=…` outside the API prefix. It sets the 30-day HTTP-only SameSite=Lax cookie `noggin` and redirects to `/?welcome=1`. An invalid or spent token redirects to `/?expired=1`. HTTPS origins set Secure.
- A native client can exchange the same unspent token via `POST /session` with `{"token":"<magic token>"}`. The response is `{"token":"<session token>","user":{...}}`. Send the session token in `Authorization: Bearer <session token>` for up to 30 days. Keep it in secure device storage.
- Only when DEV_LOGIN=1, `POST /dev/login` accepts `{"name":"Demo"}`, sets a session cookie and returns a user. Names are limited to 40 ASCII letters, digits, spaces, hyphens and underscores. This route uses a separate demo identity namespace.

The server follows [Telegram’s bot-token validation procedure](https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app). It decodes the query once, rejects duplicate keys and builds newline-separated `key=value` pairs sorted by key, excluding only `hash`. This includes `signature` if present. It derives a binary key with HMAC-SHA-256 keyed by `WebAppData` over the bot token, signs the data-check string with that key and compares the supplied digest in constant time. The signed `auth_date` is in Unix **seconds** and may be up to one hour old or 30 seconds ahead of server time.

Only the signed `user.id` can select an existing approved account. A failed launch never creates a user or issues a session. Invalid or stale data returns 401. Unknown, pending and blocked accounts receive 403 with guidance. Send `/start` in the bot chat to request approval. A missing `TELEGRAM_BOT_TOKEN` returns 503. Keep launch data private and out of logs.

Every other API call requires an approved user and one of these credentials. The server derives the owner from the session. Admin moderation runs in Telegram. API requests from the Mini App use Noggin’s own origin, including when framed by Telegram Web. Cross-site requests and mismatched Origin headers are rejected. Local HTTP also accepts the request’s HTTP host origin. Cookie-authenticated writes without Origin require `Sec-Fetch-Site: same-origin`. Native bearer clients can omit Origin.

## Endpoints

| Method and route                                    | Request and result                                                                                                                                                          |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET /me                                             | Current user with id, name, status, admin and settings                                                                                                                      |
| PATCH /me                                           | Partial settings object. Returns the updated user and an optional `sweep` for a new auto-archive age                                                                        |
| DELETE /session                                     | Revokes the current session and clears the cookie. Returns `{"ok":true}`                                                                                                    |
| GET /events                                         | SSE stream. Each `data: changed` means refetch items, categories and settings. Heartbeats are comments. Reconnect after interruptions                                       |
| GET /categories                                     | Ordered array of the current user’s categories with nested subcategories, including hidden entries                                                                          |
| GET /categories/:id                                 | One category or subcategory                                                                                                                                                 |
| POST /categories                                    | Create a category or subcategory. Returns HTTP 201 with `{category, undo}`                                                                                                  |
| PATCH /categories/:id                               | Update, reorder, hide or restore. Returns `{category, undo?}`                                                                                                               |
| DELETE /categories/:id                              | Delete a custom branch and reassign its items. Returns `{undo}`                                                                                                             |
| GET /items                                          | Active items, newest first. Add `?includeArchived=true` for the full collection. Nonblank searches include archived matches                                                 |
| GET /items?kind=recipe&q=pasta                      | Optional exact kind filter and/or plain-language query up to 500 characters. Full-text matches ordered by FTS5 rank. Time filters use the account timezone and Monday weeks |
| GET /items?categoryId=recipe&subcategoryId=child-id | Optional exact location filters, combinable with `kind` and `q`. A parent filter alone includes all its children                                                            |
| GET /archive                                        | Archived items, most recently archived first                                                                                                                                |
| POST /archive/restore                               | Restore a batch, automatic archives or everything. Returns `{count, undo?}`                                                                                                 |
| POST /items                                         | Create a capture, returning HTTP 201 with `{item, undo}` and an additional `items` array for a batch of tasks                                                               |
| POST /artifacts                                     | Create an artifact from a description, a manual draft or a complete widget. Returns HTTP 201 with item, undo and fallback                                                   |
| POST /items/:id/actions                             | Apply an artifact action, instruction or ordered edit batch. Returns item and optional undo                                                                                 |
| GET /items/:id                                      | Single item                                                                                                                                                                 |
| PATCH /items/:id                                    | Apply the fields or one action below. Returns the changed item and optional undo                                                                                            |
| DELETE /items/:id                                   | Remove an item. Returns undo                                                                                                                                                |
| GET /items/:id/attachment                           | Original bytes or stored preview image, with detected Content-Type. Supports single byte ranges and HTTP 206                                                                |
| GET /lists/shopping                                 | Active shopping entries with id, text, checked and parent item ID in `item`                                                                                                 |
| GET /lists/todo                                     | Active task objects, including checked tasks with state done                                                                                                                |
| POST /lists/shopping/clear                          | Remove checked entries. Archive exhausted shopping captures                                                                                                                 |
| POST /lists/todo/clear                              | Archive done tasks                                                                                                                                                          |
| POST /choose                                        | Select a task with preference for short tasks. Returns item and undo                                                                                                        |
| POST /undo/:id                                      | Restore the prior state of an item, list or category mutation, once within ten minutes. Returns `{}`                                                                        |

`GET /healthz` outside the prefix is public and returns HTTP 200 with `{"ok":true}`.

## Categories

An item's `kind` determines its behaviour and derived fields. Its `categoryId` selects a top-level category of that kind. An optional `subcategoryId` selects a child of that parent. For example, a shopping list moved to a custom shopping category keeps its checked entries and stays in `GET /lists/shopping`. Display names, emoji, colours and order can change independently of the kind. Use IDs for references.

Every user starts with ten built-ins whose IDs equal their kinds. `GET /categories` returns parents in display order, each with a `subcategories` array in display order. Children have `parentId` instead of `subcategories`. Both levels have `id`, `kind`, `builtIn`, `name`, `emoji`, `color`, `description` and `archived`. For example, send this body to `POST /categories` to add a child to Recipes.

```json
{
  "parentId": "recipe",
  "name": "Dinners",
  "emoji": "🍲",
  "color": "#419d83",
  "description": "Weeknight soups and stews",
  "position": 0
}
```

Use the returned `category.id` as the child ID. To create a top-level category, omit `parentId` and optionally supply `kind` (default `note`). Children inherit the parent's kind. Neither field can change after creation. The server assigns `id` and `builtIn`.

| POST or PATCH field | Rules                                                                                                                                  |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| name                | Required on create. Trimmed, 1–40 UTF-16 code units, unique among siblings ignoring case. Control characters, `>` and `›` are reserved |
| emoji               | One Unicode emoji, including supported sequences. Defaults to 📁                                                                       |
| color               | Hex string `#RRGGBB`. Defaults to the parent’s colour or violet for a new parent                                                       |
| description         | Optional sorting examples up to 160 UTF-16 code units. Send an empty string to clear                                                   |
| archived            | Boolean. Defaults to false. Set true to hide a category, false to restore                                                              |
| position            | Zero-based destination index among all siblings, including hidden ones. Omit to append on create or retain order on edit               |

There are at most 40 parents including the ten built-ins and 12 children per parent. Hidden entries count toward the limits. Hide a branch to exclude it from category chips, automatic custom sorting, Move and Telegram Home. This does not archive the captures. Item reads, including explicit location filters, still return them. A hidden built-in remains the fallback for its kind. Credentials detected in names or examples are rejected with 422. When classification is enabled, [sorting limits](../README.md#sorting-and-upgrades) apply to the category data shared with the model.

**Assigning items.** JSON and multipart `POST /items` accept `categoryId` and `subcategoryId`, as does JSON `PATCH /items/:id`. For example, send `{"categoryId":"recipe","subcategoryId":"child-id"}`. A child ID alone implies its parent. Sending only a parent ID clears the child. To stay in the same parent and clear the child, PATCH `{"subcategoryId":null}`. An explicit destination sets the kind and bypasses automatic sorting. Any explicit kind must agree. Nonexistent or foreign IDs return 404. Mismatched paths and assignments to hidden destinations return 400. Artifacts can move only between artifact categories. For other items, a move across kinds rebuilds derived fields from the body and preserves the item ID, creation time, attachment, pin and archive flags.

**Deletion and Undo.** Confirm deletion in the client before calling DELETE. Built-ins can be hidden but cannot be deleted. Deleting a child moves its items up to its parent. Deleting a custom parent removes its children and moves all affected items to the built-in category of the same kind, including archived items. The tree and item updates are atomic. POST the owner’s undo token to `/undo/:id` within ten minutes. A conflicting category edit, changed item or dangling assignment blocks the entire Undo with 409. Refetch categories and items after mutations.

**Upgrade compatibility.** Startup uses an idempotent SQLite transaction to add `category_config(user_id, tree)`. A missing row supplies the original ordered defaults until the first category change. Legacy items without a stored `categoryId` return their kind as the ID. Startup does not rewrite existing item JSON, FTS rows or Undo history. Existing kind filters and list endpoints continue to work across all categories of that kind.

## Captures and actions

For text, POST a JSON object like `{"body":"milk, eggs and bread"}`. For media, send multipart form data with one `file` up to 20 MiB and optional `body`. Supported inputs include JPEG, PNG, WebP, GIF, AVIF, HEIC, MP3, MP4/M4A, Ogg/Opus, WAV, WebM, AAC and FLAC. A body is required without media and is limited to 20,000 characters. Either format accepts optional `kind` to override classification.

Explicit capture kinds are `link`, `video`, `shopping`, `recipe`, `contact`, `task`, `ai_snippet`, `note` and `heard`. With no explicit kind or category, `POST /items` can also create an `artifact` from text or an audio transcript for a request such as “make a morning routine with timers”. For audio, only the transcript is checked for intent. A match saves just the artifact and discards the recording. Use the artifact endpoint to choose a widget explicitly. An example task creation response follows.

```json
{
  "item": {
    "id": "example",
    "revision": "version",
    "kind": "task",
    "categoryId": "task",
    "body": "Call Sam",
    "title": "Call Sam",
    "created": 1780300800000,
    "state": "now",
    "minutes": 5,
    "started": 1780300800000
  },
  "undo": "undo-id"
}
```

**Multiple tasks.** A text capture or audio transcript listing 2–20 distinct to-dos can create several tasks in one transaction. For example, `{"body":"todo: call Sam at 5, water the plants and pay rent"}` returns `items` containing three full task objects in capture order. The existing `item` field equals `items[0]`. Each task uses its own short title as its body and inherits the capture’s category and subcategory. Single captures keep the existing response. Editing an item never splits it.

Use the single `undo` token with `POST /undo/:id` within ten minutes to remove the entire batch. If any task has changed or been deleted, the request returns 409 and leaves all tasks untouched. Undo the newer change first. A recording is stored once and playable through each task’s attachment endpoint. Noggin retains the file while any item or unexpired Undo references it.

Missing `archived`, `pinned`, `short`, and `checked` flags mean false. Links may have url and description. Contacts can supply phone and email. Recipes contain ingredients and steps as string arrays. Shopping entries and tiny task steps have id, text and checked. File metadata has id, mime, ext and audio. Download by **item ID**. Mutations can affect other items, such as the next task. Refresh lists after writing.

| PATCH field               | Behavior                                                                                                          |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| body                      | Replace text, preserving current kind by default and rebuilding derived fields                                    |
| kind                      | Reclassify with an explicit type. A change of type without a destination uses the corresponding built-in category |
| categoryId, subcategoryId | Move to a visible category or child as described under [Categories](#categories)                                  |
| pinned, archived          | Boolean flags                                                                                                     |
| minutes                   | Task estimate, integer 1–1440                                                                                     |
| entry                     | Toggle this shopping entry ID on its parent                                                                       |
| step                      | Toggle a zero-based tiny step index                                                                               |
| action                    | One of now, next, later, done, toggle, skip, stuck, resume or ingredients                                         |

`stuck` produces 3–5 tiny steps and starts a five-minute interval when `short` is true. Otherwise the timer uses `minutes`. Count down from `started` without marking the task failed. `resume` restarts the estimate. `skip` rotates the task. `ingredients` creates and returns a shopping capture. An empty mutation can omit the undo token. Clear requests return an undo token when anything changes.

## Settings and Archive

`GET /me` includes `settings.autoArchive`. Send a partial settings object to `PATCH /me`. The allowed `autoArchive` values are the string `"never"` (default) and the numbers `1`, `3`, `7`, `14` and `28`. Numeric strings and other values return 400. Changing to a new numeric age runs a sweep in the same transaction and adds `sweep` to the returned user, for example `"sweep":{"count":2,"batchId":"exampleBatch"}`. Show the count even when zero. A zero count has no batch ID. Switching to `"never"` leaves existing archives alone.

Settings also accept `theme` (system, light or dark), `nudges` (0, 1, 3 or 5), `quietStart` and `quietEnd` (24-hour HH:MM), and `timezone` (IANA name). For example, PATCH /me with

```json
{
  "autoArchive": 7,
  "theme": "dark",
  "nudges": 1,
  "quietStart": "21:00",
  "quietEnd": "08:00",
  "timezone": "America/Chicago"
}
```

The server checks approved accounts at startup and every 30 minutes. An item must be older than the selected number of 24-hour periods since `updatedAt`, falling back to `created`. Pins (including live Telegram artifact pins), tasks outside `done`, unchecked shopping, unfinished checklists and packing lists, and running routines are excluded. Sweeps and restores send one SSE change per affected owner. Refetch active items, Archive and any open search.

Archived items have `archived:true`, `archivedBy` (`"auto"` or `"manual"`) and `archivedAt` in Unix milliseconds. Automatic archives also carry the sweep’s `archiveBatch`. Clear ticked counts as manual. Legacy archives have no known archive date and appear after dated archives. Ties use newest capture first. Nonblank `q` includes archived matches even with kind or location filters. Use the archive flag to label these results.

- **Single item** — `PATCH /items/:id` with `{"archived":true}` to archive manually or `{"archived":false}` to restore.
- **Undo a sweep** — `POST /archive/restore` with `{"scope":"batch","batchId":"exampleBatch"}`. This restores only items still archived by that sweep, preserving later edits. IDs remain usable while items belong to the batch, independently of the ten-minute Undo log. Empty, missing-owner and foreign batches return 404.
- **Bulk restore** — confirm before sending `{"scope":"all"}` to the same endpoint for everything in Archive, including manual archives and cleared captures. Use `{"scope":"auto"}` for automatic archives across all batches. No matches returns `{"count":0}`. The owner always comes from the session.

Restoring clears archive metadata, keeps the item's kind, location and progress, and refreshes `updatedAt` so a full interval must pass before another sweep can move it. Existing `/undo/:id` tokens can reverse a restore within ten minutes.

## Artifacts

`GET /items?kind=artifact` lists your artifacts. Add `&q=boxes` to search the indexed title and plain-text summary, including entries and cells. Use `GET /items/:id` for one item. Each has `kind: "artifact"`, a server-generated ID and revision, `title`, derived `body`, the validated `artifact` and a server-managed `progress` object. Render every string as text. The Mini App opens `/?artifact=<id>` through the usual sign-in flow. The ID grants no access.

### Create

Send **one** of these bodies to `POST /artifacts`. Each accepts optional `categoryId` and `subcategoryId` fields for a visible artifact category.

- `{"description":"Make a two-step morning routine and pin it"}` requests generation. The description limit is 20,000 characters. A trailing “pin it” or “and pin” requests pinning. AI calls, including a retry after invalid output, share the monthly budget. Without a usable result, including descriptions over the provider’s 12,000-character limit, `fallback` is true and the item is a local checklist.
- `{"type":"tracker","title":"Little things","items":"Water 8 cups, Read 10 pages"}` builds locally. Optional `items` is a string up to 10,000 characters separated by commas or new lines. Use `Stretch 2 min` for durations, `Name: Jo` for fields and `Model | Price\nBreeze | $80` for a table.
- `{"artifact":{"type":"checklist","title":"Moving","sections":[{"title":"Today","items":[{"text":"Boxes","done":false}]}]},"pinned":true}` supplies a complete widget. The `pinned` flag is optional.

Every widget requires a `type` and a `title` of 1–100 characters. Unknown properties, supplied IDs and invalid shapes are rejected. Text is trimmed and control characters are stripped. Labels and section titles allow 60 characters, item and step text 160. Numeric inputs are integers.

| Type      | Additional widget fields                                                                                                      |
| --------- | ----------------------------------------------------------------------------------------------------------------------------- |
| checklist | `sections` (1–12). Each has an optional `title` and an `items` array of `{text,done}` with boolean done. Up to 60 items total |
| packing   | Same as checklist, with optional `qty` (1–999) per item                                                                       |
| tracker   | `counters` (1–12) of `{label,count,target?,unit?}`. Count 0–999999, target 1–999999, unit up to 24 characters                 |
| table     | `columns` (1–12 labels) and `rows` (1–16 arrays of text cells up to 100 characters). Each row matches the column count        |
| routine   | `steps` (1–30) of `{text,seconds?}`. Durations are 1–86400 seconds                                                            |
| card      | `fields` (1–12) of `{label,value}`. Values allow 0–500 characters                                                             |
| poll      | The title is the question. `options` holds 2–12 strings of up to 160 characters each                                          |

### Interact and edit

Send `{"op":"tick","index":0}` to `POST /items/:id/actions`. Indices are zero-based. List indices count items across sections in order. Clients can send the item's current `revision` as the raw `If-Match` header. A stale revision returns 409. Refetch on conflict or an SSE change.

| Widget             | Actions                                                                                                                          |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| Checklist, packing | `tick` toggles the item at `index`                                                                                               |
| Tracker            | `increment` or `decrement` with `index`. `reset` clears all counts                                                               |
| Table              | `star` with row `index` toggles `progress.pick`                                                                                  |
| Routine            | `start` starts or resumes, `pause` holds, `next` advances or finishes, `back` returns one step, `reset` returns to the beginning |
| Poll               | `vote` with option `index` toggles the private `progress.vote` and clears the random pick. `pick` sets a random `progress.pick`  |
| Card               | `set_field` with `index` and `value` changes one field                                                                           |

Routine `progress.current` is the step index, or the number of steps when finished. `elapsed` holds milliseconds accumulated before the current run. Add the time since `started_at` (Unix milliseconds) when non-null. Subtract this total from the step duration and clamp at zero. The user decides when to advance.

The same endpoint accepts `{"instruction":"add book van"}` (up to 2,000 characters) or a single edit or an atomic batch like `{"operations":[{"op":"add_section","title":"Kitchen"},{"op":"add_item","text":"Kettle"}]}`. Batches contain 1–12 edits applied in order. AI can propose only these edits. The server validates the resulting widget before saving.

- `rename` takes `title`. `remove_item` takes `index` for any widget.
- `add_section` takes `title` for lists. `check` and `uncheck` take an item `index`.
- `add_item` takes `text`. Lists accept a `section` index (defaults to the last section), packing accepts `qty`, routines accept `seconds`, and polls append the text as an option.
- `add_counter` takes the counter properties. `add_row` takes `cells`. `add_field` takes `label` and `value`. `set_field` works in batches too.

`PATCH /items/:id` accepts `pinned`, `archived`, `categoryId` and `subcategoryId` on artifacts. Artifacts can only move within the artifact kind. Pinning updates that artifact’s Telegram message independently of Home. Use `DELETE /items/:id` and `POST /undo/:id` as for other items. Telegram delivery is asynchronous.

## Failures

Errors use `{"error":"<friendly message>"}`. Expect 400 for invalid fields or uploads, 401 for missing, expired or revoked sessions, 403 for origin or permission failures, 404 for missing and other users’ objects, 409 for conflicting edits or newer changes blocking undo, 416 for invalid byte ranges, 422 for likely credentials, and 500 for unexpected failures. A 416 response has a Content-Range header and no JSON body. Avoid recording login URLs, payloads and credentials in logs.
