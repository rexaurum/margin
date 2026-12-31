# Margin

Margin is a free, self-hosted notes and tasks app. You can write a thought down, keep it as a note, and turn only the actionable lines into tasks. Each task stays linked to the line it came from, so ticking one ticks the other.

- **Web app (PWA):** installs on phones, tablets and desktops, and works offline after the first load.
- **Sync server:** Node and SQLite in a single small process that you host.
- **MCP endpoint:** lets Claude or ChatGPT search, read, add and update your tasks and notes, with the same rules as the app.

There are no plans, trials, credits, ads or paid feature flags. The only cost is whatever you pay to host it. The optional *Publish* section also needs an account with Post for Me, a separate paid service.

---

## Quick start (local)

```bash
npm install
npm run build          # builds web/dist and server/dist
npm start              # http://localhost:8787
```

To develop with hot reload, run `npm run dev`. The web app runs on :5173 and passes `/api` and `/mcp` through to :8787.

Open the app and start writing. Without an account, everything is stored in this browser's IndexedDB. Go to **Settings → Sync across devices** to create the first account, which becomes the owner. The device then uploads what it already holds and keeps the same IDs, so links survive.

## Put it online (needed for phones and for Claude/ChatGPT)

Claude.ai and ChatGPT can only reach an MCP server on the public internet over **https**. Choose one of these:

| Option | Steps | Cost |
| --- | --- | --- |
| **Any VPS + Docker + Caddy** | `docker compose up -d`, then point a domain at the VPS and put [Caddy](https://caddyserver.com) in front of it (`margin.example.com { reverse_proxy localhost:8787 }`). Caddy gets the certificate for you. | Your VPS |
| **Fly.io** (set up) | See *Deploy to Fly.io* below. Every push to `main` deploys automatically. | Free plan: one 256 MB machine and a 1 GB volume fit in the $5 monthly allowance |
| **Home computer + Cloudflare Tunnel** | Run `npm start`, then run `cloudflared tunnel --url http://localhost:8787` (use a named tunnel for a stable address). | Free tunnel; the computer must stay on |
| **Home computer + Tailscale Funnel** | `tailscale funnel 8787` | Free tier; the computer must stay on |

### Deploy to Fly.io

1. Create a Fly.io account at https://fly.io and choose the **Free** plan.
2. In the Fly dashboard, create an **organization token** (Tokens → Create token, for your personal organization). Copy it.
3. On GitHub, open `rexaurum/margin` → **Settings → Secrets and variables → Actions → New repository secret**. Name it `FLY_API_TOKEN` and paste the token.
4. Open **Actions → Deploy to Fly.io → Run workflow**. The first run creates the app `margin-rexaurum` and its volume in Sydney, then deploys it. Later pushes to `main` deploy on their own.
5. Open https://margin-rexaurum.fly.dev straight away and create your account under **Settings → Sync**. The first account becomes the owner, and sign-ups close after that.

If the name `margin-rexaurum` is taken, change `app` and `MARGIN_PUBLIC_URL` in `fly.toml`.

Set `MARGIN_PUBLIC_URL=https://your.domain` so the MCP links the app generates use the right address.

### Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | 8787 | HTTP port |
| `MARGIN_DATA_DIR` | `./data` | SQLite database, backups, `last-backup.txt` |
| `MARGIN_PUBLIC_URL` | (request host) | Public base URL used in generated MCP addresses |
| `MARGIN_ALLOW_SIGNUP` | `0` | Set to `1` to let more people create accounts. Each account is a separate private space. |
| `MARGIN_BACKUP_HOURS` | 24 | Online SQLite backup interval. Up to 14 copies are kept in `data/backups/`, using at most 40% of the disk. Each copy is checked, and none is written without room for it. Settings shows the last one. Set to `0` to disable. |
| `MARGIN_POSTFORME_KEY` | (off) | Post for Me API key. Turns on *Publish* for the server's owner. |

**Resources:** about 60 MB of RAM when idle. Storage is the database plus 14 backups. A personal workload is easily under 100 MB.

## Connect Claude or ChatGPT (MCP)

1. In Margin, open **Settings → Connect Claude or ChatGPT → Create connection**, then copy the address (`https://…/mcp/mgn_m_…`).
2. Add it to your assistant:
   - **Claude** (web, desktop, mobile): Settings → Connectors → *Add custom connector* → paste the address.
   - **ChatGPT**: Settings → Apps & Connectors → Advanced → Developer mode → *Create*. Paste the address and choose "No authentication", because the secret is part of the address.
   - **Claude Code**: `claude mcp add --transport http margin https://…/mcp/mgn_m_…`
3. Ask something like "What's on my Margin today?" or "Turn the action lines in my *Meeting minutes* note into tasks."

**Tools:** `search`, `fetch`, `list_events` (connected calendars, read-only), `find_time` (free slots), `list_tasks`, `add_task` (accepts natural language; `parent_id` makes a subtask), `update_task` (also moves a card between lists, fills in custom fields, archives a card and sets *Up next*), `complete_task`, `reopen_task`, `delete_task` (moves to Trash), `list_projects` (in use, or the archive), `show_board`, `create_project` (with its lists), `organise_project` (archive, restore, pin, colour, add lists), `list_filters`, `list_templates`, `use_template`, `list_habits`, `mark_habit`, `week_summary`, `list_notes`, `create_note`, `append_to_note`, `convert_note_lines`. `convert_note_lines` defaults to a dry run that shows the proposals first. Every tool goes through the same idempotent operation pipeline as the app and only sees its own account's data.

Treat a connection address like a password, and revoke it in Settings if it leaks. Revoked tokens stop working immediately. Full OAuth for connectors is planned.

## Publish videos to your pages

*Publish* schedules one video to many YouTube, Facebook, Instagram, TikTok and Threads pages. [Post for Me](https://www.postforme.dev) delivers it, using platform apps that are already approved.

1. Create a **Quick Start** project at postforme.dev, then an API key.
2. On Fly.io, open the app's **Secrets** and add the key as `MARGIN_POSTFORME_KEY`. Elsewhere, set it as an environment variable and restart.
3. In Margin, open **Publish → Pages**, connect each page, and give pages of the same brand the same brand name.

Limits in this version: one video per post (no photos or text-only posts), no view counts, and assistants can't see or create posts. Publish needs a connection, and its posts aren't in the JSON export (they are in the server backups).

## Architecture

```
shared/   domain model, quick-add parser, recurrence, ops (idempotent mutations), note merge, views
server/   Express + better-sqlite3: auth, /api/sync push/pull, revisions, FTS5 search, /mcp, static web
web/      React + Vite PWA: IndexedDB store, durable outbox, sync loop, UI
```

- **One mutation pipeline.** Every change is an `Op` (`put`, `complete`, `convert`, `patchNote`, …) with a unique `opId`. `applyOp` is pure and deterministic, and runs on the device right away and again on the server. The server records applied `opId`s, so retries never duplicate anything. Completing a recurring task writes a record with the ID `taskId@occurrence`, which means even a *new* op for the same occurrence is a no-op, unless it was made after an undo.
- **Linked tasks.** A converted line gets the task ID `tb_<blockId>`, so reopening the preview or retrying can't make a second task. Completing a task ticks the line, and ticking the line completes the task. If the line is deleted, the task keeps a source excerpt.
- **Notes sync per block.** Each edited block carries its previous text. The editor sends only what was typed since the version it started from, so a line added meanwhile survives. If devices change the same block, every version is kept and the app asks which one to use. Every server version of a note is stored, so you can restore it from *Version history*.
- **Formatting is Markdown.** Each line stores its inline Markdown. The line being edited shows the marks; the others show the result. A table is one line whose text is a Markdown table, so two devices editing the same table at once keep both copies. `[[links]]` go by note title, which keeps exports readable and lets assistants write them. If two notes share a title, the link opens the one edited last.
- **Time.** Tasks store a local date, a wall-clock time and an IANA zone. A 9am Sydney task stays at 9am across daylight-saving changes. A relative reminder moves with its task. An absolute reminder stays at its instant.
- **Reminders.** The server checks every 15 seconds and sends encrypted Web Push messages. Its signing keys are generated once and kept in the database, so there's nothing to configure and restoring a backup keeps devices registered. Notification buttons carry a signed token that works for that one reminder for 3 days. The machine must stay running for reminders to arrive on time.
- **Calendars.** The server downloads each link, expands events from 90 days back to 400 days ahead and stores them outside the synced records. Links must be https on a public host, and the address is checked at connection time, so a link can't reach the server's own network. Links are never sent back to the app.
- **Records.** Tasks, notes, projects, filters, templates, habits, habit days and focus sessions all sync through the same pipeline. A habit day's ID is `habitId@date`, so two devices can't count it twice. Creating a focus session adds its minutes to the task inside the same change, so retries don't add them again. A board's lists, custom fields and automations live on their project, so if two offline devices both change one project's lists, the last change wins. Tasks are never lost: an unknown list shows as "No list". Project groups were removed in December 2026; their old records still sync and restore, and nothing shows them.
- **Automations.** Rules never run inside `applyOp`. Whoever makes a change (the app, an assistant, or the Done button on a reminder) calls `followUps`, which returns ordinary ops to send after it. No rule runs twice for one change, so rules can't loop. Due-date rules run on the server every minute, or in the app when there's no account. Each task records which due date a rule has handled (`ruleLog`), so a card moved back by hand stays there.
- **Publishing.** Kept apart from the synced records: its own tables (`publish_*`), its own routes, online only, and only for the server's owner with a signed-in session. Videos go from the device straight to Post for Me's storage, which deletes them after posting. Three rules stop a post going out early or twice. Every save must say *draft*, *now* or a time. A post is marked `sending` before the request, and if no answer comes, the checker finds it by its external ID instead of sending it again. Changes stop 2 minutes before a post is due. Post for Me treats a missing time as "immediately", so drafts are also sent with a date a year away. Account records there include login tokens; `postforme.ts` picks out the few fields that may leave it.
- **Offline.** A service worker caches the app. Data lives in IndexedDB, and changes queue in a durable outbox until the server acknowledges them. A change and its queue entry are stored in one transaction. If the device can't store it, a banner says so and the app keeps trying. If the server refuses a change, it stays under *Settings → changes need attention* until you send it again or discard it.
- **Signing in.** A device remembers whose data it holds (`margin.owner`). Signing back in to the same account sends only the changes made since and takes everything newer. A first sign-in compares each record and uploads only what the account lacks or has an older copy of. A different account replaces the data on the device, after asking. Revoking access is authoritative: a 401 stops sync, and local data stays on the device.

## Tests

```bash
npm test                     # 113 unit/integration tests (publishing, domain, boards, automations, the archive, up next, finding time, data safety, backups, habits, focus, review, note formatting and links, filters, templates, sync, merge, push, calendar, MCP over HTTP)
npm run typecheck
python3 e2e/anniversary.py   # 360px phone walkthrough (needs Python Playwright + Chrome, server on :8787)
MARGIN_DATA_DIR=… python3 e2e/reminders.py   # push buttons, snooze, overdue (fresh data dir, same one as the server)
MARGIN_DATA_DIR=… python3 e2e/today.py       # up next, folded habits, finding time (fresh data dir, same one as the server)
MARGIN_DATA_DIR=… python3 e2e/calendar.py    # mouse and touch dragging, outside events (fresh data dir, same one as the server)
MARGIN_DATA_DIR=… python3 e2e/organise.py    # sections, boards, filters, templates (fresh data dir, same one as the server)
MARGIN_DATA_DIR=… python3 e2e/boards.py      # boards, table, calendar, timeline, dashboard, automations, fields, mirrors, the archive (fresh data dir, same one as the server)
MARGIN_DATA_DIR=… python3 e2e/notes.py       # formatting, note links, tables, folding (fresh data dir, same one as the server)
MARGIN_DATA_DIR=… python3 e2e/routines.py    # habits, focus timer, weekly review (fresh data dir, same one as the server)
MARGIN_DATA_DIR=… python3 e2e/safety.py      # forces the situations that could lose a change (fresh data dir, same one as the server)
MARGIN_POSTFORME_KEY=test MARGIN_POSTFORME_URL=http://localhost:8799 npm start   # then, with a fresh data dir:
python3 e2e/publish.py       # pages, upload, scheduling, results, retries, against a stand-in for Post for Me
python3 e2e/desktop.py       # keyboard capture, account + 2nd device, MCP, offline reconnect (fresh data dir)
```

---

## Handover: status

**Implemented** means it is a real, persisted workflow. **Tested** means it is covered by the automated tests or the browser walkthroughs above.

| Area | Status |
| --- | --- |
| Inbox, Today (overdue group, done-today, *Clear for today.*), Upcoming agenda + unscheduled tray with drag-free *Schedule* | Implemented, tested (browser) |
| Quick Add: dates, times, durations, deadlines, recurrence (fixed and after completion), #project, @label, p1–p4, self-corrections, locale day/month order, removable chips that turn a phrase back into plain text, multi-line capture with per-item accept | Implemented, tested (unit + browser) |
| Notes: autosave, headings/checklists/bullets/quote/code, Markdown shortcuts, paste, tags, pins, notebooks (project collections), Markdown import/export, Trash, version history (synced accounts) | Implemented; editor tested in browser |
| Note formatting: bold, italic, strikethrough, code, web links, numbered and nested lists, dividers, tables, headings that fold (remembered per device). Toolbar above the phone keyboard, Ctrl+B/I/E/K, Markdown as you type and on paste | Implemented, tested (unit + browser, phone and desktop) |
| Links between notes: type `[[` to pick or create a note, *Linked from* at the bottom of each note, renaming a note updates links to it | Implemented, tested (unit + browser) |
| Linked conversion: select lines → review → create; source jump with highlight; two-way checkbox; idempotent re-conversion; unlink; deleted-source excerpt | Implemented, tested (unit + 360px browser) |
| Task detail: schedule/time/duration/deadline as separate fields, priority, project, labels, repeat, relative and absolute reminders with exact preview, estimate vs actual, timer that survives a reload, subtasks, duplicate, Trash/undo | Implemented; partly tested |
| Recurrence: fixed vs completion-relative, missed occurrences skipped, undo, completion history, DST-safe | Implemented, tested (unit) |
| Search (in-app, plus server FTS5 for MCP) | Implemented, tested |
| Accounts, sync, offline outbox, local→account upload keeping IDs, second device, offline edit + reconnect | Implemented, tested (browser + server) |
| MCP server (Claude, ChatGPT, Claude Code) | Implemented, tested over HTTP with the official SDK client. Needs a public https URL, which depends on your hosting. |
| Export JSON / CSV / Markdown; restore with preview and collision choice; server daily backups | Implemented; restore checks the whole file first and is stored as one change; tested (browser) |
| Dictation (browser Web Speech) with pause/resume, denied-permission handling, disclosure of where audio goes | Implemented; depends on browser support (Chrome, Edge, Safari) |
| Text-file capture (.txt, .md, .eml, .csv, .html) | Implemented. Photos and PDFs are refused honestly. |
| Reminders | Background push with **Done** and **Snooze 10 min**, turned on per device in Settings. Timed tasks remind at their start automatically. Sent once per device, retried on failure, up to 6 hours late. Tested (server, service worker and browser) with the external push service stubbed. iPhone and iPad need Margin on the Home Screen and don't show the buttons; tapping opens the task. |
| Overdue rescheduling | Move one task to today, or all to today, tomorrow, next week or a date, with one undo. Repeats keep their rhythm. Tested (browser) |
| Up next | One chosen task at the top of Today, with *Start focus* and *Choose another*. Syncs. Goes away when it's done or moved to a later day. Tested (unit + server + browser) |
| Find time | From a task: pick a length and see free slots in the next two weeks, around timed tasks and connected calendars, within chosen hours (remembered per device). One tap books it, with undo; the deadline never moves. Says when the calendar couldn't be checked. All-day events don't block time. Tested (unit + server + browser) |
| Calendar | Day, 3-day, week and month. Drag tasks from the tray, between times and days, to all-day or off the calendar; drag the bottom edge to change the duration; tap a slot to add. Touch: hold, then drag. Keyboard: Alt + arrows. Later repeats show dashed and don't move. Tested with mouse and touch (browser) |
| Outside calendars | Read-only Google, Outlook and iCloud events through private iCal links, refreshed every 15 minutes, with repeats, exceptions and time zones. The last copy stays when a refresh fails or the device is offline. Private feed of scheduled tasks for other calendar apps. Tested (unit + server); not yet tried with a live Google account. No two-way sync: that needs a Google Cloud project |
| Projects | Shown as coloured boards with open, late and finished counts, pins and search. *All cards* is one table across every project. No groups or categories |
| Project archive | *Add to archive* in any project's menu, and offered when every card is done. Its tasks leave Today, Upcoming, calendars, filters and reminders; nothing is deleted. *Restore* brings it back. Tested (unit + server + browser) |
| Boards | The default for every project. Lists have colours, card limits, sorting, folding (remembered per device), and can be dragged into order, emptied into another list or archived. Cards have label chips, a colour, subtask progress and chosen fields, and can be found by words, label, priority or due date. Finished cards stay a week, then move to *Archived cards*. Drag with a mouse, hold first on touch, Alt + arrows, C to archive, or each card's menu. Phones show one full-width list at a time. Tested with mouse and touch (browser) |
| Other views of a project | Outline, table (edit in place, sort by any column), month calendar (drag between days), timeline (drag a bar to move it, its end to change the deadline) and dashboard. Tested (browser) |
| Custom fields | Text, number, date, choice or tick box, per project, optionally on the front of cards. Tested (unit + server + browser) |
| Automations | When a card lands in a list, is ticked, or nears its due date, or when you press a card button: move, tick, label, prioritise, colour, date, archive or put at the top. No run limit. New boards tick what lands in Done and move what's ticked there. Tested (unit + server + browser) |
| Mirrored cards | One card on several boards, with its own place on each. Automations run only on its own project's board. Tested (unit + browser) |
| Saved filters | Built from date, deadline, priority, project, labels (with or without), words, sort and grouping, with a live count. Tasks added inside a filter pick up its project, label, date or priority. Tested (unit + browser) |
| Templates | Save a project as a template, edit it, or start from a ready-made one. Dates are stored as days after a start date. Creates a new project or adds to an existing one, with undo. Tested (unit + browser) |
| Publish | Pages grouped by brand, one video to many pages, a caption per page, YouTube and TikTok settings, drafts, scheduling, post now, results per page with a push alert, and a retry for the pages that failed. Posts show on the calendar. Tested (unit + server + browser) against a stand-in; **not yet tried with a real Post for Me account** |
| Habits | On certain days or a number of times a week, with streaks, a 12-week history you can correct, pausing, and a reminder that's skipped once it's ticked (with a Done button). Shown on Today, folded to one line once all are done. Tested (unit + server + browser) |
| Focus timer | Sessions with breaks (longer after every fourth), pause, custom lengths, and a bar on every page. Time is added to the chosen task once, and can be removed. Runs from clock times, so closing the app loses nothing; the server sends the alert if reminders are on. One timer per device. Tested (unit + server + browser) |
| Weekly review | Five steps: look back, Inbox, overdue, week ahead, finish. Saves a note tagged `weekly-review`. A half-done review stays on the device. Tested (unit + browser) |
| Docker / Fly config | Clean build and production run verified; the Docker image itself is built by Fly on the first deploy |

**Planned (build order 2–3):** view counts for published posts; publishing tools for assistants, with approval in Margin; note templates; extraction rules; two-way Google/Outlook calendar sync; shared workspaces with owner/admin/member/guest roles, invitations, project messaging, workload and reports, Project Health; OAuth for MCP connectors; native widgets and watch apps. None of these will ever be paywalled.

**Decided against:** photo and file attachments; project groups (both December 2026).

**Assumptions:**
- SQLite is used instead of PostgreSQL so one person can host Margin with one file to back up. The data access layer is small, so a PostgreSQL adapter is a contained change.
- Each account is a separate private space until team workspaces arrive.
- "next Friday" said early in the week means Friday of the following week. The chip shows the exact date so you can check it.
- "by <date>" is read as a deadline, not a scheduled date.
