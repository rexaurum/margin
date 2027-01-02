# Margin

Margin is a free, self-hosted notes and tasks app. You can write a thought down, keep it as a note, and turn only the actionable lines into tasks. Each task stays linked to the line it came from, so ticking one ticks the other.

- **Web app (PWA):** installs on phones, tablets and desktops, and works offline after the first load.
- **Sync server:** Node and SQLite in a single small process that you host.
- **MCP endpoint:** lets Claude or ChatGPT search, read, add and update your tasks and notes, with the same rules as the app.

There are no plans, trials, credits, ads or paid feature flags. The only cost is whatever you pay to host it. *Social Studio* talks to each platform directly, with no publishing service in between. X is the one platform that charges for its API.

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
| `MARGIN_MEDIA_MB` | 400 | How much of the disk Social Studio's library may use. At least 120 MB always stays free. |
| `MARGIN_SECRET_KEY` | (a file) | Optional. Encrypts social account access. Without it, a key is made once in `data/social.key`. |
| `MARGIN_LINKEDIN_VERSION` | 202611 | LinkedIn API version. When LinkedIn retires it, Margin tries newer ones by itself. |

**Resources:** about 60 MB of RAM when idle. Storage is the database plus 14 backups. A personal workload is easily under 100 MB.

## Connect Claude or ChatGPT (MCP)

1. In Margin, open **Settings → Connect Claude or ChatGPT → Create connection**, then copy the address (`https://…/mcp/mgn_m_…`).
2. Add it to your assistant:
   - **Claude** (web, desktop, mobile): Settings → Connectors → *Add custom connector* → paste the address.
   - **ChatGPT**: Settings → Apps & Connectors → Advanced → Developer mode → *Create*. Paste the address and choose "No authentication", because the secret is part of the address.
   - **Claude Code**: `claude mcp add --transport http margin https://…/mcp/mgn_m_…`
3. Ask something like "What's on my Margin today?" or "Turn the action lines in my *Meeting minutes* note into tasks."

**Tools:** `search`, `fetch`, `list_events` (connected calendars, read-only), `find_time` (free slots), `list_tasks`, `add_task` (accepts natural language; `parent_id` makes a subtask), `update_task` (also moves a card between lists, fills in custom fields, archives a card and sets *Up next*), `complete_task`, `reopen_task`, `delete_task` (moves to Trash), `list_projects` (in use, or the archive), `show_board`, `create_project` (with its lists), `organise_project` (archive, restore, pin, colour, add lists), `list_filters`, `list_templates`, `use_template`, `list_habits`, `mark_habit`, `week_summary`, `list_notes`, `create_note`, `append_to_note`, `convert_note_lines`, `social_overview`, `social_insights`, `add_social_video`, `draft_social_post`, `content_research`, `content_idea`, `save_content_idea`, `save_creator_posts`, `save_trends`. `convert_note_lines` defaults to a dry run that shows the proposals first. Every tool goes through the same idempotent operation pipeline as the app and only sees its own account's data.

Treat a connection address like a password, and revoke it in Settings if it leaks. Revoked tokens stop working immediately. Full OAuth for connectors is planned.

## Social Studio

Write a post once and send it to Facebook Pages, Instagram, Threads, YouTube (and Shorts), TikTok, LinkedIn, X, Pinterest and Bluesky, now or later. The server sends it, so your devices can be off.

**Turning a platform on.** Open **Social Studio → Accounts**. Bluesky needs only an app password. Every other platform accepts posts only from a registered developer app, so you make a small one of your own, once. The setup screen lists the steps, the return address to paste, and what to expect:

| Platform | Cost | Works for your own accounts | Limits worth knowing |
| --- | --- | --- | --- |
| Bluesky | Free | Straight away | No view counts |
| YouTube, Shorts | Free | Yes, no audit for public uploads since November 2026 | 100 uploads a day. Press *Publish app* on Google's consent screen, or access ends every 7 days |
| Facebook Pages | Free | Yes, for Pages you manage | Not personal profiles. Switch the Meta app to *Live* |
| Instagram | Free | Yes, Business or Creator accounts linked to a Facebook Page. Uses the Facebook app | Pictures between 4:5 and 1.91:1 in the feed |
| Threads | Free | Yes, once you add yourself as a tester | |
| TikTok | Free | To your TikTok inbox: you finish the post in the app | Direct public posting needs TikTok's audit, and TikTok says it doesn't approve tools made only for your own accounts. Videos only here |
| LinkedIn | Free | Your own profile | Connect again every 60 days. Company pages and numbers need an API that only registered businesses can get |
| X | About US$0.015 a post, US$0.20 with a link | Yes | Reading numbers is off until you turn it on |
| Pinterest | Free | After Pinterest grants *Standard* access | Use a business account |

Facebook, Instagram, Threads and Pinterest fetch your media from Margin, so `MARGIN_PUBLIC_URL` must be a public https address.

### Research (Content Intelligence)

**Social Studio → Research** helps you decide what to make. Add a channel (who it's for, keywords, language, country) and Margin reads public trends and news in the background, scores what fits that channel, and shows how each score was reached.

| Page | What it's for |
| --- | --- |
| **Today** | Ideas, a report each morning, and alerts, under five questions: what to make, what's trending, what's next, how to make it, what to improve |
| **Discover** | Every subject seen, with filters, gaps, trending sounds, a year of interest with a two-week estimate, and YouTube's own search and popular lists |
| **Creators** | Accounts you watch, side-by-side comparison, and posts that did 2× to 1,000× a creator's usual |
| **Ideas** | A board from *Discovered* to *Performance*, a calendar, and a full brief for each: script, storyboard, prompts, caption. One tap makes a note, a task or a draft post |
| **Tools** | Hooks and titles in English, Tagalog, Taglish and Cebuano, a title checklist, and checks for a video (measured on your device) or a script |
| **Setup** | Channels, agents and their schedules, sources, AI providers, spending limits |

TikTok, Instagram, Threads, X and Facebook have no free feed of trends. **Discover → Add trends** takes what you've seen in the apps, or copies a request for an assistant that also has a trend tool connected (vidIQ's free plan works).

It's free to run. Nothing is ever posted from here, and no AI is needed: a connected assistant can write the full briefs, or you can add an Anthropic key or any service that speaks the OpenAI chat format, within daily and monthly limits. Sources, scoring and limits are explained in [`docs/content-intelligence.md`](docs/content-intelligence.md).

**The library** holds pictures and videos for posts only; tasks and notes still have no attachments. A file clears out a day after every account has confirmed its post, or after two weeks if any account failed or couldn't confirm. One that's never used goes after a week. Choose *Always keep* for ones you reuse. Keep your originals.

**Google Drive** can hold the videos instead. In the Google project you made for YouTube, turn on the *Google Drive API* and the *Google Picker API* (both free), then use **Google Drive** in the composer, *Schedule several* or the library. You choose videos in Google's own window, and Margin can open only those (the `drive.file` permission). It keeps the details and a small still, copies a video to the server while its post is being sent, and removes that copy afterwards. Each video has to fit in `MARGIN_MEDIA_MB`. If a video is deleted or edited in Drive after you add it, Margin doesn't send it, and tells you up to a day ahead. Pictures still go through the library, because they're resized on your device first.

**Videos from Claude** go straight in. Ask it something like "Send this to Noynoy Films on every page, tomorrow at 6pm". It asks Margin for a one-time address (`add_social_video`), uploads the file from its own shell, and prepares the post with `draft_social_post`. The post waits under **Waiting for your OK** and you get a notification. Nothing is sent until you tap **Approve**, which only a signed-in person can do: a connection address can't. If a post changes after you opened the page, the tap is refused and you look again. Claude's network settings have to allow your Margin address.

**Writing help** works through your connected assistant for free, or in the composer with your own Anthropic key.

**Moving servers:** take `social.key` along with the database, or connect the accounts again. Backups hold account access only in encrypted form, and the key is never in them. Posts and media aren't in the JSON export.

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
- **Social Studio** (`shared/src/social.ts`, `shared/src/insights.ts`, `server/src/social/`, `web/src/views/studio/`). Its own tables (`social_*`) and routes (`/api/social`), online only, for signed-in sessions. `engine.ts` holds the rule everything follows: a post never goes out early, and never twice. Each account's copy is a row with its own progress. The one request that makes a post real is marked first (`commit`); if its answer is lost, the platform is asked what happened (`settle`) before anything is sent again, and if it can't say, a person decides. A post more than 3 hours late asks instead of sending. Platforms are small adapters behind one interface (`platforms/types.ts`); adding one means adding a file. Tokens and app secrets are encrypted with AES-256-GCM, bound to their row. Assistants can read and save drafts, never schedule or publish.
- **Content Intelligence** (`shared/src/intel.ts`, `server/src/intel/`, `web/src/views/studio/research/`). Its own tables (`intel_*`) and routes (`/api/social/intel`). All the arithmetic is pure and shared. The server does one small thing at a time every 20 seconds: a source, a creator, an agent, a lookup. What's due is stored in the database, so a restart carries on. A signal nobody publishes is listed as unknown, never counted as zero.
- **Offline.** A service worker caches the app. Data lives in IndexedDB, and changes queue in a durable outbox until the server acknowledges them. A change and its queue entry are stored in one transaction. If the device can't store it, a banner says so and the app keeps trying. If the server refuses a change, it stays under *Settings → changes need attention* until you send it again or discard it.
- **Signing in.** A device remembers whose data it holds (`margin.owner`). Signing back in to the same account sends only the changes made since and takes everything newer. A first sign-in compares each record and uploads only what the account lacks or has an older copy of. A different account replaces the data on the device, after asking. Revoking access is authoritative: a 401 stops sync, and local data stays on the device.

## Tests

```bash
npm test                     # 297 unit/integration tests (Research, Social Studio's engine and nine platforms, domain, boards, automations, the archive, up next, finding time, data safety, backups, habits, focus, review, note formatting and links, filters, templates, sync, merge, push, calendar, MCP over HTTP)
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
npx tsx e2e/studio-server.ts /tmp/fresh   # Margin with pretend platforms, on :8787
python3 e2e/studio.py        # connecting, writing, uploading, calendar, sending, lost answers, repeats, numbers; phone and desktop
python3 e2e/research.py      # Research: channel, scores, creators, board, brief to draft post, video check, offline; phone and desktop (fresh studio-server)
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
| Social Studio | Nine platforms by their own APIs, brands, a composer with previews and a version per account, library, calendar with dragging, several at once, repeating posts, templates, receipts, retries, insights, CSV and printed reports, writing help, assistant drafts. Tested (unit + server + browser, phone and desktop) against stand-ins that follow each platform's documentation; **not yet tried with real accounts** |
| Research (Content Intelligence) | Channels, trends from Google, Wikipedia, Bluesky, Mastodon, Hacker News and news feeds, explained scores, forecasts that check themselves, creators and breakout posts, ideas board, briefs, agents, alerts, reports, assistant tools. Tested (unit + server + browser); the trend sources were also read live. **Not yet tried with live YouTube or Instagram lookups** |
| Habits | On certain days or a number of times a week, with streaks, a 12-week history you can correct, pausing, and a reminder that's skipped once it's ticked (with a Done button). Shown on Today, folded to one line once all are done. Tested (unit + server + browser) |
| Focus timer | Sessions with breaks (longer after every fourth), pause, custom lengths, and a bar on every page. Time is added to the chosen task once, and can be removed. Runs from clock times, so closing the app loses nothing; the server sends the alert if reminders are on. One timer per device. Tested (unit + server + browser) |
| Weekly review | Five steps: look back, Inbox, overdue, week ahead, finish. Saves a note tagged `weekly-review`. A half-done review stays on the device. Tested (unit + browser) |
| Docker / Fly config | Clean build and production run verified; the Docker image itself is built by Fly on the first deploy |

**Planned (build order 2–3):** note templates; extraction rules; two-way Google/Outlook calendar sync; shared workspaces with owner/admin/member/guest roles, invitations, project messaging, workload and reports, Project Health; OAuth for MCP connectors; native widgets and watch apps. None of these will ever be paywalled.

**Decided against:** photo and file attachments on tasks and notes (Social Studio's library is separate); project groups (both December 2026).

**Assumptions:**
- SQLite is used instead of PostgreSQL so one person can host Margin with one file to back up. The data access layer is small, so a PostgreSQL adapter is a contained change.
- Each account is a separate private space until team workspaces arrive.
- "next Friday" said early in the week means Friday of the following week. The chip shows the exact date so you can check it.
- "by <date>" is read as a deadline, not a scheduled date.
