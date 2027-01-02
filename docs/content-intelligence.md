# Content Intelligence (Research)

What it reads, how it scores, and what it can't know. Checked 2 January 2027.

## Sources

| Source | Gives | Read | Notes |
| --- | --- | --- | --- |
| Google Trends feed | Searches now, by country, with up to three headlines | hourly | Rounded counts ("2,000+"), ten at a time |
| Wikimedia page views | Most read articles by country; a year of daily readers for one article | twice a day; weekly for each keyword | Country lists are two days behind. Language links show whether a Tagalog or Cebuano article exists |
| Bluesky trends | Trending subjects with post counts | every 2 hours | An `unspecced` endpoint, so it may change without notice |
| Mastodon trends | Hashtags on mastodon.social | every 3 hours | Counts are turned into a rolling day |
| Hacker News (Algolia) | Front page | every 3 hours | |
| News feeds | Rappler, GMA, Philstar, Inquirer, ABC, SBS, Guardian Australia, BBC, and any RSS or Atom feed you add | hourly | Used for coverage; headlines that match a keyword become subjects |
| YouTube Data API | Search, popular lists, public channel figures | on request; watched channels every 3 to 8 hours | Through your own connected channel. Free: 100 searches and 10,000 units a day |
| Instagram Business Discovery | Public figures of professional accounts | every 3 to 8 hours | Through your own connected account. Written from Meta's documented fields, not yet tried live |
| CSV, JSON, assistant | Anything you bring | on request | The only way in for TikTok, Facebook, Threads and X |

**Not available for free, so not offered:** TikTok, Facebook, Threads and X trends, trending sounds, viewers' ages, and anybody else's shares, saves, retention or completion.

### YouTube's rules decide some of this

[Developer policy III.E.4.h](https://developers.google.com/youtube/terms/developer-policies) doesn't let an app create its own metrics from API data unless YouTube has audited and approved it. So for watched YouTube channels Margin shows YouTube's figures untouched and works out no averages, multiples or scores. They're deleted or refreshed within 30 days. *Setup → Limits* has a switch for a project YouTube has approved. YouTube's public channel feeds aren't used, because its `robots.txt` asks automated readers not to. Numbers imported from a file or brought by an assistant aren't API data, and are compared normally.

## Scores

Every score is a sum of named parts out of 100. A part that isn't known is left out of both sides of the sum and listed as unknown. Open any subject to see them.

- **Viral potential:** interest now 30, growth 25, freshness 20, seen in several places 15, speeding up 10, creators you watch 10.
- **Opening:** fits the channel 40, viral potential 30, little competition 15, room left 15. Off-topic subjects are held to 25.
- **Competition:** headlines in three days 60, watched creators' posts 40. How many videos exist isn't known.
- **Saturation:** age 40, past its peak 30, coverage 30.
- **Fit:** your keywords and pillars 70, place 30. A "never suggest" word makes it 0.
- **Effort:** length 50, fact checking 30, on camera 20.

They are estimates, not chances of going viral. *Setup* shows whether higher scores really did better once about five ideas have results.

**Stages** (new, emerging, accelerating, breakout, trending, peaking, saturated, declining, evergreen, resurfacing) come from the readings: `trendStage` in `shared/src/intel.ts`. Time windows are rules of thumb for each stage.

**Breakout posts** compare a post with the middle of that creator's other posts at least two days old, the same format when there are five or more. Under five, nothing is shown.

**Forecasts** use a year of Wikipedia readers: a weekly rhythm plus a fading trend. Each is first replayed on its own past. If no trend beats "nothing changes", that's what it shows. The range is where 8 in 10 of those replays landed. Each forecast is kept and checked a week later.

**Learning** uses your own posts with view counts (YouTube ones only with the switch above): which kinds of first line do better than that account's usual, at least three posts each, pulled towards "no difference" when there are few.

Subjects about deaths and disasters are only put forward to news, documentary and history channels, and get no jokes, quizzes or reaction faces.

## Agents

Each channel starts with two: *Daily report* (5:47am) and *Watch for openings* (when something new is read). Jobs, schedule, thresholds and notifications can be changed. An event is alerted once, and again only if it becomes a breakout. A suggested subject isn't suggested again for two months. Agents use AI only if you tick that, and only within the limits.

## AI

Order: your Anthropic key from *Accounts → Writing help*, then any providers added in *Setup*. If one fails or would pass a limit, the next is tried. The worst case is checked against the limits before each request (US$0.25 a day and US$3 a month to start with, for everyone on the server). Keys are encrypted like social tokens and stay with the address they were entered for. Without a provider, rules give you titles, hooks, a storyboard outline and sources, and leave the script empty, because rules can't know facts.

Assistant tools: `content_research`, `content_idea`, `save_content_idea`, `save_creator_posts`. They can't post, schedule or delete.

## Storage and load

Measured in a 60-step-a-round simulation of 30 busy days with five channels: about 10 MB on disk, and it runs inside a 48 MB heap. Idle memory didn't change. Subjects are kept 45 days by default (at most 3,000), headlines 6 days, daily reports 45 days, unpicked suggestions 5 days. Ideas you keep stay until you put them aside.

## Undoing it

The update only adds tables named `intel_*`. The version before it ignores them, so reverting the pull request is safe, and nothing else changes. The daily backups hold the research too. To remove it for good, drop those tables after reverting.

## Not built, and why

- **Real A/B tests of titles and thumbnails:** no platform offers this to apps. YouTube Studio has *Test and compare*.
- **Watching someone else's video:** Margin can't download it. *Check a video* measures your own files; an assistant that can watch a link can do the rest.
- **Trending sounds, viewers' ages and gender, others' retention:** no free, permitted source.
- **Reading comments under other people's posts:** paste some into *Check a script*.
