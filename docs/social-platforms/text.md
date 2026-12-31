# X / LinkedIn / Bluesky: direct API reference (compiled 2026-12-31)

**Labels.** `[V]` = read on the official page linked at the head of that block. `[NV]` = **NOT VERIFIED (from general knowledge)**. `[INF]` = my inference from verified facts.
Every line carries a label, or sits under a heading that sets one for the whole block.
**Freshness.** Pages came through a cache. X pages: stored copies of 26-27 Oct 2026. LinkedIn: Oct-Dec 2026. Bluesky: Dec 2026. Re-check X prices in the Developer Console before going live.
**Budget.** All 25 web calls used. The `[NV]` items are what did not fit. Worklist at the end.

## 0. Decisions at a glance

| | X | LinkedIn | Bluesky |
|---|---|---|---|
| Auth to build | OAuth 2.0 code + PKCE, confidential client | OAuth 2.0 code, secret in body | App password (simple) or OAuth (PAR+DPoP) |
| Access token | 2 h [V] | 60 days [V] | minutes, refresh on demand [V] |
| Unattended refresh | yes, `offline.access` [V] | **No, limited to selected partners** [V]: reconnect about every 60 days | yes |
| Cost | $0.015/post, **$0.20/post with URL** [V] | no price seen on pages read; free [NV] | free [NV] |
| Approval | developer account + prepaid credits | self-serve for own profile [NV]; org pages and all stats need Community Management API | none [NV] |
| Impressions | yes [V] | yes, with approval [V] | not exposed [NV] |

---

## 1. X (API v2)

### 1.1 OAuth
Source: https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code

| Item | Value | |
|---|---|---|
| Authorize | `GET https://x.com/i/oauth2/authorize` | [V] |
| Params | `response_type=code, client_id, redirect_uri, scope` (space-separated), `state` (max 500 chars), `code_challenge, code_challenge_method=S256` (`plain` also accepted) | [V] |
| Token | `POST https://api.x.com/2/oauth2/token`, form-encoded | [V] |
| Code exchange body | `grant_type=authorization_code, code, redirect_uri, code_verifier` | [NV] |
| Refresh body | `grant_type=refresh_token, refresh_token` (+ `client_id` for public clients) | [V] |
| Client auth | Confidential (Web App / Automated App): `Authorization` header, no `client_id` in body. Public: `client_id` in body | [V] |
| Header form | `Basic base64(client_id:client_secret)` | [NV] |
| Code lifetime | **30 seconds** | [V] |
| Access token | 2 hours | [V] |
| Refresh token | issued only with `offline.access` | [V] |
| Refresh rotation | single-use, each refresh returns a new one; about 6 months life. Persist atomically and serialise refreshes | [NV] |
| Revoke | `POST https://api.x.com/2/oauth2/revoke` form `token, token_type_hint` | [NV] |
| redirect_uri | exact match with a registered callback | [V] |

Scope names are [V]; the mapping to use is [INF]:
- (a) publish: `tweet.read tweet.write users.read media.write offline.access`
- (b) stats: `tweet.read users.read offline.access`

Doc trap [V]: the page's sample URL uses scope names such as `account.follows.read` that are missing from its own scope table. Use the table names.

### 1.2 Media upload v2
Source: https://docs.x.com/x-api/media/quickstart/media-upload-chunked (all [V] except where marked)

```
POST https://api.x.com/2/media/upload/initialize      JSON {media_type, total_bytes, media_category}
  -> data.id, data.media_key, expires_after_secs (86400)
POST https://api.x.com/2/media/upload/{id}/append     multipart: segment_index (from 0), media
POST https://api.x.com/2/media/upload/{id}/finalize
  -> size, processing_info? {state, check_after_secs}
GET  https://api.x.com/2/media/upload?command=STATUS&media_id={id}
  state: pending -> in_progress -> succeeded | failed
```
- **Old `command=INIT|APPEND|FINALIZE` on `POST /2/media/upload` is the previous protocol; do not send it.** STATUS still uses `command=STATUS`.
- Chunk: keep at or under 5 MB; server maximum 8 MB.
- `media_category`: `tweet_image, tweet_gif, tweet_video, amplify_video, dm_image, dm_gif, dm_video, subtitles`
- No `processing_info` on finalize means ready now. Otherwise poll after `check_after_secs`.

| Category | Default | Premium/verified |
|---|---|---|
| tweet_image | 5 MB | same |
| tweet_gif | 15 MB | same |
| tweet_video / amplify_video | 20 min / 8 GB | 125 min / 16 GB |
| subtitles | 1 MB | same |

Too long for the account: the *create post* call returns 403 (not the upload). [V]

Alt text: `POST https://api.x.com/2/media/metadata` (existence [V], rate-limit page). Body `{"id":"<media_id>","metadata":{"alt_text":{"text":"..."}}}`, max 1000 chars [NV]. Call before creating the post [NV]. Billed as "Media Metadata", $0.005 [V, pricing page].

### 1.3 Create post
`POST https://api.x.com/2/tweets` with `media.media_ids` [V, media page]. The rest of this block is [NV]:
```
Authorization: Bearer <user access token>
Content-Type: application/json
{"text":"...",
 "media":{"media_ids":["..."]},                       // string ids
 "reply":{"in_reply_to_tweet_id":"..."},              // thread
 "quote_tweet_id":"...",                              // not together with media/poll
 "poll":{"options":["a","b"],"duration_minutes":1440},
 "reply_settings":"following|mentionedUsers|subscribers|verified"}
201 -> {"data":{"id":"...","text":"...","edit_history_tweet_ids":["..."]}}
DELETE https://api.x.com/2/tweets/{id} -> {"data":{"deleted":true}}     // endpoint existence [V]
```
Permalink [NV]: `https://x.com/{username}/status/{id}` (username from `GET /2/users/me`); `https://x.com/i/status/{id}` works without it.

### 1.4 Limits
Text and media counts, all [NV]:
- 280 weighted. Weight 1 for code points 0-4351, 8192-8205, 8208-8223, 8242-8247. Everything else (CJK) weight 2. Emoji sequence = 2. NFC-normalise first.
- Any URL = 23 whatever its real length. Bare domains with a valid TLD also count as URLs. Official library: `twitter-text`.
- Premium accounts up to 25,000.
- Up to 4 photos, **or** 1 GIF, **or** 1 video.

Rate limits [V]. Source: https://docs.x.com/x-api/fundamentals/rate-limits

| Endpoint | Per user | Per app |
|---|---|---|
| POST /2/tweets | 100 / 15 min | 10,000 / 24 h |
| DELETE /2/tweets/:id | 50 / 15 min | - |
| POST upload initialize, append, finalize (each) | 1,875 / 15 min | 180,000 / 24 h |
| GET /2/media/upload | 1,000 / 15 min | 100,000 / 24 h |
| POST /2/media/metadata | 500 / 15 min | 50,000 / 24 h |
| GET /2/tweets | 5,000 / 15 min | 3,500 / 15 min |
| GET /2/tweets/:id | 900 / 15 min | 450 / 15 min |
| GET /2/users/me | 75 / 15 min | - |
| GET /2/users/:id/tweets | 900 / 15 min | 10,000 / 15 min |
| GET /2/tweets/analytics | 300 / 15 min | 300 / 15 min |

Headers [V]: `x-rate-limit-limit`, `x-rate-limit-remaining`, `x-rate-limit-reset` (Unix seconds).
Separate account-level daily posting cap (about 2,400/day) [NV].

### 1.5 Errors
| Case | Signal | |
|---|---|---|
| Rate limited | 429, code 88; wait until `x-rate-limit-reset`, then exponential backoff | [V] |
| Video too long for account | 403 at create post | [V] |
| Credits exhausted / spend cap reached | requests are blocked [V, pricing page]; status probably 402 (credits) or 403 (cap) | status [NV] |
| Token expired | 401, `title:"Unauthorized"` -> refresh once, retry once | [NV] |
| Dead refresh token | 400 `invalid_request` / `invalid_grant` from token URL -> reconnect | [NV] |
| Duplicate text | 403, `detail` mentions duplicate content -> permanent | [NV] |
| Missing scope | 403 | [NV] |
| Transient | 500, 502, 503, 504 -> backoff. No idempotency key: check own timeline before re-posting | [NV] |

Error shape [NV]: problem JSON `{title, detail, type, status}`, sometimes `errors[]`. A 200 can also carry `errors[]` for partial results.

### 1.6 Stats
Source: https://docs.x.com/x-api/fundamentals/metrics (all [V] except where marked)

| Group | Fields | Access |
|---|---|---|
| `public_metrics` | `impression_count, like_count, reply_count, retweet_count, quote_count, bookmark_count` | any token, no age limit stated |
| `non_public_metrics` | `url_link_clicks, user_profile_clicks, engagements` (sample also shows `impression_count`) | user token, own posts, **last 30 days only** |
| `organic_metrics` | `impression_count, like_count, reply_count, retweet_count, url_link_clicks, user_profile_clicks` | user token, own posts, last 30 days |
| media public | `view_count` | `expansions=attachments.media_keys&media.fields=public_metrics` |
| media non-public | `playback_0_count, _25_, _50_, _75_, _100_` | user token, 30 days |

```
GET /2/users/{id}/tweets?max_results=100&tweet.fields=created_at,public_metrics   // owned read
GET /2/tweets?ids=a,b,c&tweet.fields=public_metrics          // max 100 ids [NV]
GET /2/users/me?user.fields=public_metrics                   // [NV] followers_count, following_count, tweet_count, listed_count
GET /2/tweets/analytics                                      // exists [V]; params ids,start_time,end_time,granularity [NV]
```
Asking for `non_public_metrics` on posts older than 30 days yields errors [NV]: split requests by age.

### 1.7 Webhooks
X Activity API delivers events, billed per event [V, pricing page]: `post.create` $0.005; `follow.follow` / `follow.unfollow` $0.010; `post.delete` not billed. Event-price page (found, not opened): https://docs.x.com/x-api/activity/event-pricing
Handshake [NV]: GET with `crc_token` -> reply `{"response_token":"sha256="+base64(HMAC_SHA256(consumer_secret, crc_token))}`; POSTs signed in `x-twitter-webhooks-signature`. Not needed for publishing.

### 1.8 Cost
Source: https://docs.x.com/x-api/getting-started/pricing (all [V], copy of 27 Oct 2026)

| Item | Price |
|---|---|
| Create post | **$0.015** |
| Create post **with URL** | **$0.200** |
| Create post, summoned | $0.010 |
| Interaction delete | $0.010 |
| Media metadata (alt text) | $0.005 |
| Post read | $0.005 each |
| User read; follower/following read | $0.010 each |
| **Owned reads** (own data, own app; 12 endpoints under `/2/users/{id}/` incl. tweets, mentions, followers) | **$0.001 each** |

- Prepaid credits, no subscription or minimum. Balance can dip slightly negative, then calls block.
- Optional auto-recharge and a per-cycle spending limit you set. Set the limit.
- Cap: 3 million post reads per cycle; beyond that Enterprise.
- Repeat reads of the same resource in one UTC day are deduplicated (soft guarantee).
- Promotion: $20 credit after saving a card and making a first purchase.
- **No free tier and no Basic/Pro monthly tier appear on the page.** Status of legacy subscriptions: not found.
- Official April 2026 change notice exists but its site bars automated reading, so not read: https://devcommunity.x.com/t/x-api-pricing-update-owned-reads-now-0-001-other-changes-effective-april-20-2026/263025

[INF]
- 30 posts/month = $0.45 without links, **$6.00 with links**. Each post in a thread is a separate create, so a link in a reply also costs $0.20.
- Pull stats through `/2/users/{id}/tweets` ($0.001) rather than `/2/tweets?ids=` ($0.005).
- The app must sit under the same X account that posts to count as "own app"; confirm in the Console.
- A forum thread titled "Undocumented PostCreate usage for media uploads" suggests uploads may bill as posts. Title seen only, unconfirmed. Do one test upload and check usage: https://devcommunity.x.com/t/undocumented-postcreate-usage-for-media-uploads-please-clarify-pay-per-use-billing/274646

---

## 2. LinkedIn

### 2.1 OAuth
Source: https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow

| Item | Value | |
|---|---|---|
| Authorize | `GET https://www.linkedin.com/oauth/v2/authorization` with `response_type=code, client_id, redirect_uri, state, scope` | [V] |
| Token | `POST https://www.linkedin.com/oauth/v2/accessToken`, form: `grant_type=authorization_code, code, client_id, client_secret, redirect_uri` | [V] |
| Client auth | form fields in body | [V] |
| PKCE | not documented for this flow; do not send | [V] absence |
| Code lifetime | 30 min | [V] |
| Access token | 60 days (`expires_in` 5184000) | [V] |
| Refresh token | only for a limited set of partners. Response fields `refresh_token, refresh_token_expires_in` | [V] |
| Refresh call | same token URL, `grant_type=refresh_token, refresh_token, client_id, client_secret`; 365-day TTL that does not reset | [NV] |
| Without refresh | rerun authorize. Silent if still logged in to LinkedIn **and** the old token has not expired | [V] |
| Changing scopes | needs re-authorisation | [V] |
| Revoke | none on this page. `POST https://www.linkedin.com/oauth/v2/revoke` (`client_id, client_secret, token`) | [NV], low confidence |
| Introspect | `POST https://www.linkedin.com/oauth/v2/introspectToken` same fields -> `active, expires_at, scope` | [NV] |

Build [INF]: store `expires_at`, show a reconnect prompt from day 50.

Scopes (names [V] from the access page in 2.8 unless marked):

| Need | Scopes |
|---|---|
| Publish as member | `w_member_social` + `openid profile` [NV] for the URN |
| Publish as organization | `w_organization_social` |
| List my organizations | `rw_organization_admin` |
| Member post stats | `r_member_postAnalytics` |
| Member follower stats | `r_member_profileAnalytics` |
| Org post reads / stats | `r_organization_social` / `rw_organization_admin` |

`r_member_social` (read back a member's own posts) is **restricted to approved users** [V, posts page]. So store everything about member posts at publish time.

### 2.2 Versioning
Source: https://learn.microsoft.com/en-us/linkedin/marketing/integrations/recent-changes?view=li-lms-2026-10 (copy of 8 Dec 2026)
- Headers on every `/rest` call [V]: `Linkedin-Version: YYYYMM`, `X-Restli-Protocol-Version: 2.0.0`.
- **Latest seen: `202611`** [V]. A 202612 may exist by now; not seen.
- Sunsets [V]: 202510 -> 15 Oct 2026; 202511 -> 16 Nov 2026; **202601 -> 15 Jan 2027**.
- So each version lives about 12 months [INF]. 202611 should last to about mid-Nov 2027 [INF]. Make it a config value.
- Sunset version returns 426 `NONEXISTENT_VERSION` [NV].
- Only the first 100k of 177k characters of the change log were read; the later part covers older months.

### 2.3 Identity and organizations (block is [NV] except scopes above)
```
GET https://api.linkedin.com/v2/userinfo              // no version header; scopes openid profile
  -> {sub, name, picture, ...}                        // author = "urn:li:person:" + sub
GET https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED
  -> elements[].organization  "urn:li:organization:123"
GET https://api.linkedin.com/rest/organizations/{id}  -> localizedName, vanityName
```

### 2.4 Create post
Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api?view=li-lms-2026-11
```
POST https://api.linkedin.com/rest/posts                                             [V]
Authorization: Bearer ... | Linkedin-Version: 202611 | X-Restli-Protocol-Version: 2.0.0
Content-Type: application/json
{"author":"urn:li:person:XXX",            // or urn:li:organization:123
 "commentary":"<little text, escaped>",
 "visibility":"PUBLIC",                   // CONNECTIONS also for members [NV]
 "distribution":{"feedDistribution":"MAIN_FEED","targetEntities":[],"thirdPartyDistributionChannels":[]},
 "lifecycleState":"PUBLISHED",            // only value accepted on create
 "isReshareDisabledByAuthor":false,
 "content": <see below>}                  // omit for text only
201, post URN in response HEADER x-restli-id: urn:li:share:... or urn:li:ugcPost:...  // body is not the source
```

| Content | JSON | |
|---|---|---|
| Video | `{"media":{"id":"urn:li:video:..","title":".."}}` | [V] |
| Single image | `{"media":{"id":"urn:li:image:..","altText":".."}}` | `altText` [NV] (absent from this page) |
| Multi-image | `{"multiImage":{"images":[{"id":"urn:li:image:..","altText":".."}]}}`, 2-20 images | body [NV]; organic-only [V] |
| Link | `{"article":{"source":"https://..","title":"..","description":"..","thumbnail":"urn:li:image:.."}}` | [V] |

- **No URL scraping** [V]: supply title, description and thumbnail yourself or the card is bare.
- Delete: `DELETE /rest/posts/{urlencoded urn}` -> 204, idempotent [V].
- Edit: `POST /rest/posts/{urlencoded urn}` + `X-RestLi-Method: PARTIAL_UPDATE`, body `{"patch":{"$set":{"commentary":".."}}}` -> 204 [V].
- Get: `GET /rest/posts/{urlencoded urn}?viewContext=AUTHOR` [V] (needs a read scope).
- Permalink [NV]: `https://www.linkedin.com/feed/update/{urn}/`, both `share` and `ugcPost` URNs.

### 2.5 Commentary escaping ("little text")
Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/little-text-format?view=li-lms-2026-11 (rules [V])
- Backslash-escape all of these **always**, even when no mention or tag is used: `| { } @ [ ] ( ) < > # \ * _ ~`
- Mention: `@[Name](urn:li:organization:123)`; org name must match in full, case-sensitive.
- Hashtag: `#word`, or template `{hashtag|\#|word}`.
- Page does not say what unescaped text does. Known symptom: post silently cut at the character [NV].

Helper (string output checked locally in Node, not against LinkedIn):
```js
const esc = s => s.replace(/[\\|{}@\[\]()<>#*_~]/g, '\\$&');
const little = s => s
  .split(/((?<![\p{L}\p{N}_&\/])#[\p{L}\p{N}_]+)/u)
  .map((p, i) => i % 2 ? `{hashtag|\\#|${esc(p.slice(1))}}` : esc(p)).join('');
// 'Hi (all) a_b #Two_words' -> 'Hi \(all\) a\_b {hashtag|\#|Two\_words}'
```
URLs containing `_` or `#` get escaped too, as the rule demands; test that they still link [NV]. Escape once, at send time; JSON.stringify adds its own layer.

### 2.6 Media
**Images** (block [NV]; page located, not opened: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api?view=li-lms-2026-06)
```
POST https://api.linkedin.com/rest/images?action=initializeUpload
  {"initializeUploadRequest":{"owner":"urn:li:person:XXX"}}
  -> value.uploadUrl, value.uploadUrlExpiresAt, value.image
PUT uploadUrl   raw bytes, Authorization: Bearer ...   -> 201
GET /rest/images/{urlencoded urn} -> status WAITING_UPLOAD|PROCESSING|AVAILABLE|PROCESSING_FAILED
```
JPG/PNG/GIF, under about 36.15 million pixels, GIF up to 250 frames.

**Videos** [V]. Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api?view=li-lms-2026-11
```
POST /rest/videos?action=initializeUpload
  {"initializeUploadRequest":{"owner":URN,"fileSizeBytes":N,"uploadCaptions":false,"uploadThumbnail":false}}
  -> value: video, uploadToken (may be ""), uploadUrlsExpireAt,
            uploadInstructions[]{uploadUrl, firstByte, lastByte}, captionsUploadUrl?, thumbnailUploadUrl?
PUT each uploadUrl, bytes firstByte..lastByte INCLUSIVE, Content-Type: application/octet-stream
  -> 200; save response header `etag`
POST /rest/videos?action=finalizeUpload
  {"finalizeUploadRequest":{"video":URN,"uploadToken":"<as given>","uploadedPartIds":["<etag1>","<etag2>"]}}  -> 200
GET /rest/videos/{urlencoded urn}
  -> status WAITING_UPLOAD | PROCESSING | AVAILABLE | PROCESSING_FAILED (+processingFailureReason)
```
- Slice with `buf.subarray(firstByte, lastByte + 1)`: parts are 4,194,304 bytes. The page's `split -b 4194303` example is off by one against its own ranges.
- ETags go in instruction order. Strip surrounding quotes if present [NV].
- Post only once `AVAILABLE` [INF], else `MEDIA_ASSET_WAITING_UPLOAD` / `MEDIA_ASSET_PROCESSING_FAILED`.
- Specs: MP4, 3 s to 30 min, 75 KB to 500 MB. Page contradicts itself: the `fileSizeBytes` field says 5 GB max. Enforce 500 MB.
- Thumbnail: PUT with `media-type-family: STILLIMAGE` -> 201. Captions: multipart POST, SRT, English only -> 201.

### 2.7 Limits and errors
| Limit | Value | |
|---|---|---|
| Commentary | 3,000 chars; page gives no number, only `FIELD_LENGTH_TOO_LONG` | number [NV] |
| Community Management, Development tier | **500 calls/app/24 h, 100 calls/member/24 h, no BATCH_GET, webhooks off** | [V] |
| Community Management, Standard tier | listed as unrestricted | [V] |
| Share on LinkedIn | 150 requests/member/day, 100,000/app/day | [NV] |
| Rate headers | none documented on pages read; quotas reset midnight UTC, visible in the portal's Analytics tab | [NV] |

Errors on `/rest/posts` [V unless marked]:

| HTTP | Code | Treat as |
|---|---|---|
| 400 | `INVALID_URN_TYPE, INVALID_URN_ID, MISSING_FIELD, INVALID_VALUE_FOR_FIELD, FIELD_LENGTH_TOO_LONG, INVALID_VALUE_BLANK_FIELD` | permanent |
| 401 | `EMPTY_ACCESS_TOKEN` | reconnect |
| 401 | `EXPIRED_ACCESS_TOKEN` (65602), `REVOKED_ACCESS_TOKEN` (65601), `INVALID_ACCESS_TOKEN` (65600) [NV] | reconnect |
| 403 | `ACCESS_DENIED` | missing scope or page role |
| 404 | `NOT_FOUND` | permanent |
| 409 | `CONFLICT` | retry |
| 422 | `UNPROCESSABLE_ENTITY`; duplicates land here, message names the existing URN [NV] | permanent |
| 429 | `TOO_MANY_REQUESTS` | back off; daily quota may mean waiting until 00:00 UTC [NV] |
| 500 / 503 | `INTERNAL_SERVER_ERROR` / `SERVICE_UNAVAILABLE` | retry with backoff |

Body shape [NV]: `{status, code, serviceErrorCode, message, errorDetails?}`.

### 2.8 Access and cost
Source: https://learn.microsoft.com/en-us/linkedin/marketing/increasing-access?view=li-lms-2026-10&viewFallbackFrom=li-lms-2022-11

| Product | Gives | Approval |
|---|---|---|
| Share on LinkedIn | `w_member_social` [NV] | self-serve [NV] |
| Sign In with LinkedIn using OpenID Connect | `openid profile email` [NV] | self-serve [NV] |
| Community Management API | [V] `w_member_social, w_organization_social, r_organization_social, rw_organization_admin, r_member_postAnalytics, r_member_profileAnalytics, r_organization_followers, *_social_feed` and others | [V] apply for Development tier, 12 months to complete integration, then a separate Standard application. LinkedIn may refuse even when minimums are met |

- App review page (not opened): https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review?view=li-lms-2026-10
- [NV]: applicant must be a registered legal organization with a verified company page and business email; Community Management must be the only product on its app; Standard needs a screencast. If so, plan **two LinkedIn apps**: one for member publishing, one for orgs and stats.
- Every app must be linked to a company page [NV].
- No pricing seen on any page read; API is free [NV].
- [INF] For one owner, treat own-profile publishing as the dependable path, and org pages plus all stats as optional.

### 2.9 Stats
**Member posts** [V]. Source: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/members/post-statistics?view=li-lms-2026-07
```
GET https://api.linkedin.com/rest/memberCreatorPostAnalytics
  ?q=entity&entity=(share:urn%3Ali%3Ashare%3A123)&queryType=IMPRESSION&aggregation=TOTAL
  ?q=entity&entity=(ugc:urn%3Ali%3AugcPost%3A123)&...
  ?q=me&queryType=REACTION&aggregation=DAILY&dateRange=(start:(day:4,month:5,year:2026),end:(day:6,month:5,year:2026))
  -> elements[]{count, metricType, targetEntity, dateRange?}
```
- `queryType`: `IMPRESSION, MEMBERS_REACHED, RESHARE, REACTION, COMMENT, POST_SAVE, POST_SEND, LINK_CLICKS, PREMIUM_CTA_CLICKS, FOLLOWER_GAINED_FROM_CONTENT, PROFILE_VIEW_FROM_CONTENT`.
- One metric per call. Five metrics x 20 posts uses all 100 of the Development tier's daily member calls [INF].
- `end` is exclusive. `DAILY` fails for reach, link clicks, followers gained, profile views, and for impressions on a single post.
- `metricType` changed from object to plain string in 202605 [V, change log]. Accept both.

**Member followers** [NV]: `GET /rest/memberFollowersCount?q=me` -> `elements[].memberFollowersCount`. Page (not opened): https://learn.microsoft.com/en-us/linkedin/marketing/community-management/members/follower-statistics?view=li-lms-2026-09

**Organization** [NV]. Page (not opened): https://learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/share-statistics?view=li-lms-2026-06
```
GET /rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity={enc org urn}
    [&shares=List({enc})] [&ugcPosts=List({enc})]
  -> elements[].totalShareStatistics {impressionCount, uniqueImpressionsCount, clickCount, likeCount, commentCount, shareCount, engagement}
GET /rest/networkSizes/{enc org urn}?edgeType=COMPANY_FOLLOWED_BY_MEMBER -> firstDegreeSize
```
Restli `List(...)`, `(`, `)`, `:` and `,` stay literal; only URNs are percent-encoded. `URLSearchParams` would break this: build the query by hand [INF from the samples].

### 2.10 Webhooks
"Social Actions" webhooks exist for Community Management, **disabled in Development tier** [V, access page]. Validation handshake: `challengeCode` answered with an HMAC-SHA256 hex using the client secret [NV]. Not needed for publishing.

---

## 3. Bluesky (AT Protocol)

**Docs moved:** `docs.bsky.app` now answers 302 to `bsky.network`, and old deep links can land on empty stubs. Working pages: https://bsky.network/docs/rate-limits and https://bsky.network/docs/about-bluesky-content/video

### 3.1 Auth
Sources: https://atproto.com/guides/sdk-auth and https://atproto.com/specs/oauth

| | App password | OAuth |
|---|---|---|
| Official position | Password auth acceptable for bots and command-line tools; use an app password, never the main one [V] | **Recommended for apps with an end-user login**; spec calls it the primary mechanism [V] |
| Still works? | Documented as current; no deprecation or end date on either page [V]. Not tested live | yes |
| Work needed | 2 calls | PAR + PKCE S256 + DPoP (ES256) + hosted metadata + nonce handling |
| Lifetime | access JWT "a few minutes", refresh longer, no number given [V]. In practice about 2 h / 60-90 days [NV] | access under 30 min (5 recommended). Confidential client: refresh token up to 180 days, session may be unlimited. Public client: 2 weeks [V] |
| Scope | all but account management [NV]; DMs optional | `atproto` (required) + `transition:generic` = same power as an app password [V]. `transition:*` is meant to be phased out later for granular scopes [V] |

**Recommendation** [INF]: one owner, own account -> app password first, stored encrypted, behind an auth interface so OAuth can replace it. Same scopes cover publishing and stats; public stats need no auth at all [NV].

App-password calls (method names [V]; details [NV]):
```
POST {pds}/xrpc/com.atproto.server.createSession   {"identifier":"handle|did|email","password":"xxxx-xxxx-xxxx-xxxx"}
  -> accessJwt, refreshJwt, did, handle, didDoc     // start at https://bsky.social, then use the
                                                    // #atproto_pds serviceEndpoint in didDoc as {pds}
POST {pds}/xrpc/com.atproto.server.refreshSession  Authorization: Bearer <refreshJwt>, no body
  -> new accessJwt + refreshJwt                     // old refresh token is replaced: persist both
POST {pds}/xrpc/com.atproto.server.deleteSession   Authorization: Bearer <refreshJwt>   // revoke
```
Create one session and refresh it: createSession is limited to 30 / 5 min and 300 / day [V].

OAuth steps [V, spec]:
1. Handle -> DID (verify both directions) -> DID document -> PDS.
2. `GET {pds}/.well-known/oauth-protected-resource` -> `authorization_servers[0]`; `GET {as}/.well-known/oauth-authorization-server`; check `issuer`. Take authorize, token, PAR and revoke URLs from there; never hard-code them.
3. Host client metadata JSON on https. `client_id` **is** that URL. Required: `client_id, grant_types` (incl. `authorization_code`; add `refresh_token` [NV]), `scope` (incl. `atproto`), `response_types:["code"], redirect_uris, dpop_bound_access_tokens:true`. Confidential: `token_endpoint_auth_method:"private_key_jwt"` + `jwks` or `jwks_uri`, ES256.
4. PAR is mandatory -> `request_uri` -> redirect with `client_id` + `request_uri`.
5. DPoP proof on every token and PDS call: unique `jti`; nonce rotates at least every 5 min; on a nonce error retry with the new `DPoP-Nonce`.
6. Check the token response: `sub` equals the expected DID, `scope` contains `atproto`.
7. Refresh tokens are generally single-use: lock around refresh.
- PDS calls use `Authorization: DPoP <token>` [NV]. Official Node library `@atproto/oauth-client-node` does all this [NV]. Local dev may use `client_id=http://localhost` [V].

### 3.2 Create post (block [NV] except video embed)
```
POST {pds}/xrpc/com.atproto.repo.createRecord     Authorization: Bearer <accessJwt>
{"repo":"<did>","collection":"app.bsky.feed.post",
 "record":{"$type":"app.bsky.feed.post","text":"...","createdAt":"2026-12-31T00:00:00.000Z",
           "langs":["en"],"facets":[...],"embed":{...},
           "reply":{"root":{"uri","cid"},"parent":{"uri","cid"}}}}
200 -> {"uri":"at://did:plc:xxx/app.bsky.feed.post/3kabc","cid":"bafy..."}
POST .../com.atproto.repo.deleteRecord  {"repo","collection","rkey"}
```
Nothing is auto-linked: links, tags and mentions are plain text without facets. No link preview unless you build the external embed.

Permalink [NV]: `https://bsky.app/profile/{did or handle}/post/{rkey}`, `rkey = uri.split('/').pop()`. Prefer the DID: it survives a handle change.

**Facets** (UTF-8 **byte** offsets, end exclusive; offsets checked locally with emoji and accents, not against Bluesky):
```js
const b = s => new TextEncoder().encode(s).length;
// for match m in text t:
{index:{byteStart:b(t.slice(0,m.index)), byteEnd:b(t.slice(0,m.index))+b(m[0])}, features:[F]}
// F: {$type:'app.bsky.richtext.facet#link', uri:'https://...'}
//    {$type:'app.bsky.richtext.facet#tag', tag:'Mindanao'}            // no '#'
//    {$type:'app.bsky.richtext.facet#mention', did:'did:plc:...'}     // DID, not handle
// handle -> DID: GET /xrpc/com.atproto.identity.resolveHandle?handle=...
```

**Embeds** (one per post)
```
images   {"$type":"app.bsky.embed.images","images":[{"alt":"..","image":<blob>,"aspectRatio":{"width":W,"height":H}}]}  // 1-4
external {"$type":"app.bsky.embed.external","external":{"uri","title","description","thumb":<blob>?}}
video    {"$type":"app.bsky.embed.video","video":<blob>,"aspectRatio":{"width":W,"height":H},"alt":".."}   // alt [NV], rest [V]
blob:    POST {pds}/xrpc/com.atproto.repo.uploadBlob, raw bytes, Content-Type: image/jpeg -> {"blob":{...}}  // use object as is
```
Strip EXIF before upload; the server does not do it for you. Unreferenced blobs are deleted after a while.

### 3.3 Video
Source: https://bsky.network/docs/about-bluesky-content/video ([V] unless marked)
```
0. Bluesky-hosted accounts need a verified email: check com.atproto.server.getSession (emailConfirmed [NV])
1. GET {pds}/xrpc/com.atproto.server.getServiceAuth
     ?aud=did:web:<PDS HOST>&lxm=com.atproto.repo.uploadBlob&exp=<unix now + 1800>   -> token
2. POST https://video.bsky.app/xrpc/app.bsky.video.uploadVideo?did=<did>&name=<file.mp4>
     Authorization: Bearer <token>, Content-Type: video/mp4, Content-Length: <bytes>, raw body
     -> JobStatus {jobId, blob?}
3. GET https://video.bsky.app/xrpc/app.bsky.video.getJobStatus?jobId=...   about every 1 s
     -> jobStatus {state, progress, blob?}      stop when blob is present
4. createRecord with app.bsky.embed.video
```
- **`aud` is your own PDS, not video.bsky.app, and `lxm` is uploadBlob, not uploadVideo.** Easy to get wrong.
- Error `already_exists` still carries a usable `blob`: always check for `blob` before failing.
- States `JOB_STATE_COMPLETED`, `JOB_STATE_FAILED`; anything else = in progress [NV].
- Page confirms daily video limits exist but prints no numbers. MP4, about 100 MB, 3 min, about 25/day [NV]. Read them live: `app.bsky.video.getUploadLimits` -> `canUpload, remainingDailyVideos, remainingDailyBytes` [NV].

### 3.4 Limits
Source: https://bsky.network/docs/rate-limits ([V] unless marked)

| Limit | Value |
|---|---|
| Writes per account | 5,000 points/h, 35,000/day. Create 3, update 2, delete 1 (about 1,666 creates/h, 11,666/day) |
| createSession per account | 30 / 5 min, 300 / day |
| All PDS requests per IP | 3,000 / 5 min |
| uploadBlob on Bluesky PDS | 52,428,800 bytes |
| AppView reads | no number published |
| Headers | page only refers to the IETF draft. Names `ratelimit-limit, ratelimit-remaining, ratelimit-reset, ratelimit-policy` [NV] |
| Text | 300 graphemes **and** 3,000 UTF-8 bytes [NV]. URLs count in full; shorten the visible text and facet it |
| Image in a post | embed limit is far below the blob limit. **Compress to 1,000,000 bytes or less**; raised to 2 MB at some point [NV] |

Graphemes: `[...new Intl.Segmenter('en',{granularity:'grapheme'}).segment(text)].length`

### 3.5 Errors (block [NV] except 429)
Shape `{"error":"Name","message":"..."}`

| HTTP | `error` | Action |
|---|---|---|
| 400 | `ExpiredToken` | **400, not 401**: refresh, retry once |
| 400 / 401 | `InvalidToken`, `AuthenticationRequired` | new session; bad password -> ask owner |
| 401 | `AuthFactorTokenRequired` | main password with 2FA used: ask for an app password |
| 400 | `InvalidRequest` (bad record), blob too large | permanent |
| 429 | `RateLimitExceeded`; 429 is [V] | wait for `ratelimit-reset` |
| 502 / 503 / 504 | `UpstreamFailure` etc. | backoff |

No duplicate-content check. For safe retries generate the `rkey` (TID) yourself and send it with createRecord; a repeat cannot make a second post.

### 3.6 Stats (block [NV])
```
GET https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts?uris=at://..&uris=..     // max 25, no auth
  -> posts[]{likeCount, repostCount, replyCount, quoteCount, bookmarkCount}
GET https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=<did>
  -> followersCount, followsCount, postsCount
```
**No impressions or views.** Show "not available", not 0. Followers over time: store daily snapshots.

### 3.7 Webhooks, approval, cost (block [NV])
No webhooks. Event stream instead: Jetstream `wss://jetstream2.us-east.bsky.network/subscribe?wantedCollections=app.bsky.feed.like`; polling is enough here. No app registration, review or fee.

---

## 4. Still to verify, by impact
1. **X media upload billing**: one test upload, then read usage in the Console.
2. **LinkedIn Community Management entry rules** (legal entity, sole product on app): open the app-review page in 2.8 before promising org posting or stats.
3. LinkedIn images-api, multi-image body, `altText`, 3,000-char limit; org statistics; follower count.
4. X: refresh-token rotation and life, revoke URL, create-post body, alt-text body, error bodies, 402 vs 403 on empty credits.
5. Bluesky: image byte cap, video caps, `ExpiredToken` status, header names. Lexicons in github.com/bluesky-social/atproto settle most of these.
6. LinkedIn: whether 202612 is out.
