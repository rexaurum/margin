# Content Intelligence (Research): progress

Branch `content-intelligence`, 2 January 2027. How it works: `docs/content-intelligence.md`.

| Phase | State |
| --- | --- |
| 1 Audit and architecture | done: one new area inside Social Studio, same database, sign-in, design and jobs; no new dependencies |
| 2 Database, sources, background jobs | done: caching, snapshots, retries, back-off, health, retention, restart-safe |
| 3 Free sources and discovery | done, and read live: Google Trends, Wikipedia, Bluesky, Mastodon, Hacker News, eight news feeds, your own feeds |
| 4 Scoring, outliers, history | done |
| 5 Recommendations and channels | done: up to your daily number, and fewer when the evidence runs out |
| 6 Creators and agents | done; **needs you**: first live lookup on YouTube and Instagram |
| 7 Hooks, titles, scripts, thumbnails | done; full scripts come from your assistant or an AI key, never from rules |
| 8 Workflow and calendar | done: notes, tasks, projects, draft posts |
| 9 Results and learning | done; fills in as you post |
| 10 Forecasting | done; each forecast is checked a week later |
| 11 Phone, tests, polish | done |
| 12 Deployment notes | done |

**Changed from the brief:** its 20 sections are six pages, because 20 tabs don't fit a phone. YouTube figures get no scores without YouTube's approval. **No free feed, so brought in instead:** trends and sounds from TikTok, Instagram, Threads, X and Facebook, by hand or through an assistant with a trend tool. Tried with real vidIQ answers on 2 January 2027: one TikTok sound search and one TikTok and Instagram breakout search. **Blocked by the platforms:** viewer demographics and A/B tests.

**Checked:** 284 unit and integration tests, a new browser walkthrough (phone, desktop, light, dark, offline) and the eleven older ones, the database upgrade, and a 30-day simulation of size and memory.

**Known gaps:** Instagram lookups follow Meta's documented fields but haven't met a real account. Bluesky's trends come from an endpoint it calls unfinished. `e2e/today.py` sometimes stops at *Find time*; the live version does the same (3 of 5 runs), because its pretend calendar can't be reached. Wikipedia refused some of the test machine's requests for being too frequent; Margin slows down and tries again. The existing Insights page already compares your own YouTube posts with their usual, which the same YouTube rule may cover.

---

# Social Studio: progress

Branch `social-studio`. Status words: **done** is built and tested; **needs you** can't be finished without your accounts; **not possible** is a platform's rule.

## Where it came from

- **Margin** (main): React + Vite PWA, Express + SQLite in one process, session tokens, push notifications, MCP. All kept as they were.
- **`publish-section`** (an earlier, unmerged branch): composer, brands and a duplicate-safe schedule on a paid service. Its layout and rules were reused; the paid service and its code are gone.
- **The attached source** (a single-owner Next.js/Cloudflare app): its Facebook feed and YouTube resumable upload, caption limits and per-network captions carried over in spirit. Not carried over: tokens held in the browser and sent with every request, no OAuth, no background sending, a second database, and about 60 unused interface files.

## Checklist

| Area | State |
| --- | --- |
| Native part of Margin: navigation, design, accounts, notifications, calendar, notes, tasks | done |
| One database, one sign-in, no new dependencies | done |
| OAuth with one-time links, PKCE where offered, encrypted tokens, renewal, reconnect prompts | done |
| Several accounts per platform, brands, pausing an account | done |
| Team workspaces with roles | not in Margin yet: each Margin account is its own private space |
| Facebook: text, link, photos, video, Reels, Stories | done, needs you to connect |
| Instagram: picture, Reel, carousel, Story | done, needs you to connect |
| Threads: text, link, picture, video, carousel | done, needs you to connect |
| YouTube: video, Shorts, thumbnail, audience, AI label | done, needs you to connect |
| TikTok: video to inbox | done, needs you to connect |
| TikTok: direct public posting | built; TikTok's audit is unlikely to pass for own-account tools |
| TikTok: photo posts | not built: needs a verified web address |
| LinkedIn: profile text, link, pictures, video | done, needs you to connect |
| LinkedIn: company pages, numbers | built; only registered businesses get that API |
| X: text, pictures, video | done, needs you to connect and add credit |
| Pinterest: picture, several pictures, video | done, needs Standard access |
| Bluesky: text, link card, pictures, video | done, needs you to connect |
| Different caption, hashtags, media and format per account; previews | done |
| Library with resumable uploads, alt text, clean-up | done |
| Videos kept in Google Drive, borrowed only while a post is sent | done, needs you to turn on two Google APIs; not yet tried with real Google |
| Notes and tasks into posts | done |
| Drafts, duplicate, templates | done |
| Calendar with mouse, touch and keyboard moves; time zones | done |
| Several at once; repeating posts with captions in turn | done |
| Background sending, retries, daily limits, duplicate protection, missed posts | done |
| Receipts, history, push messages | done |
| Insights: totals, comparisons, followers, best posts, times, hashtags, CSV, print | done; fills in after connecting |
| Videos sent in by an assistant, waiting for one-tap approval | done; tried with pretend platforms |
| Writing help: captions, per-account versions, hashtags, titles, plans | done through a connected assistant, or your own Anthropic key |
| Webhooks (Meta, TikTok), activity log | done, optional |

## Checks done

- 181 unit and integration tests. The engine is tested for lost answers, crashes, restarts, rate limits, ended access, stops, outages and long uploads.
- A browser walkthrough of the whole feature on a phone and a desktop screen, in light and dark, against stand-ins for the platforms.
- Margin's ten earlier browser walkthroughs still pass.
- The database upgrade from the live layout, and memory while sending large files (about 40 MB extra).
- An independent review found 20 problems, among them ways an uncertain post could be sent twice after "Try again". All 20 are fixed, the serious ones with a test each.

## Known gaps

- Nothing has been sent to a real platform. The stand-ins follow the official documentation, but some field names come from general knowledge and are marked so in `docs/social-platforms/`.
- First real test for each platform: one post, on one account, set to private or unlisted where the platform allows it.
- Facebook numbers cover feed posts; Reels may be missing from them.
- Meta's Graph API v27 came out in November 2026; this uses v25, which is supported until July 2028.
