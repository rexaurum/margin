# YouTube / TikTok / Pinterest direct API reference (researched 2026-12-31)

## How to read this
- Text with a **Source** line = confirmed on that official page.
- **[NV]** = NOT VERIFIED (from general knowledge). Not seen on an official page in this research. Check before relying on it.
- **[INF]** = my inference from verified facts.
- Method limit: official pages were read through a fetch tool that returns a summary of a stored copy (mostly 2026-12-30/31; TikTok copies carry no date). Only Pinterest `pins-create` was read directly, in a browser. "Page does not mention X" means the summary did not report it.
- 25 web calls used (the full budget). Pages still to open are listed at the end.

## Headlines
| # | Fact | Status |
|---|---|---|
| 1 | YouTube: uploads from unverified API projects are **no longer forced to private** (2026-11-02, reverses the 2020-07-28 policy) | verified on 2 pages |
| 2 | YouTube: omitted `status.privacyStatus` now means **public**. Always send it | verified |
| 3 | YouTube `videos.insert` = **1 unit in its own bucket, 100 uploads/day** (since 2026-06-01). The Dec 2025 figure (~100 units) is obsolete | verified |
| 4 | TikTok access token = **2 h**, refresh token = **180 d**, refresh token rotates every time (older docs: 24 h / 365 d) | verified |
| 5 | TikTok rules out upload utilities for accounts you or your team manage, so expect the audit to fail and posts to stay `SELF_ONLY` | rule verified, outcome [INF] |
| 6 | Pinterest Trial: pins are Sandbox entities seen only by you, and **Sandbox cannot create video pins** | verified |
| 7 | Pinterest: a sole-user app can still request Standard access | verified |

---

# 1. YOUTUBE

## 1.1 OAuth
Source: https://developers.google.com/identity/protocols/oauth2/web-server (first 100k of 125k characters read)
```
AUTHORIZE  GET  https://accounts.google.com/o/oauth2/v2/auth
  client_id*  redirect_uri*  response_type=code*  scope* (space-delimited)
  state  access_type=offline (returns refresh_token on first exchange)  prompt=consent (forces a new refresh_token)
  include_granted_scopes  enable_granular_consent  login_hint     prompt: none|consent|select_account
TOKEN      POST https://oauth2.googleapis.com/token
  code  grant_type=authorization_code  redirect_uri  client_id  client_secret
  -> access_token, expires_in (use the value; not a fixed number), refresh_token, scope
     refresh_token_expires_in only when the user granted time-based access
REVOKE     POST https://oauth2.googleapis.com/revoke      token=<token>
```
- Redirect URI: https required (localhost exempt); no raw IP hosts; scheme, case and trailing slash must match exactly.
- `invalid_grant` = bad/expired code or token, or deleted/disabled account -> send the user through consent again.
- The page's table marks `client_secret` optional. Send it for a Web client [NV].
- [NV] Refresh: POST same token URL, form-encoded, `client_id, client_secret, refresh_token, grant_type=refresh_token`; no new refresh_token normally returned, so keep the old one.
- [NV] PKCE accepted for web clients: `code_challenge` = base64url(SHA256(verifier)) without padding, `code_challenge_method=S256`; then `code_verifier` at token exchange.

Refresh token expiry. Source: https://developers.google.com/identity/protocols/oauth2
| Cause | Detail |
|---|---|
| Publishing status "Testing" + External user type | **expires after 7 days** (exempt only if scopes are just name/email/profile) |
| Unused | 6 months |
| Too many | 100 live refresh tokens per Google account per client ID; oldest silently dropped |
| Other | user revoked; time-based grant ended; admin policy; password change (Gmail scopes only) |

Token sizes: code <= 256 B, access <= 2048 B, refresh <= 512 B.
[NV] Setting the consent screen to "In production" without verification avoids the 7-day expiry, but shows the unverified-app warning and a 100-user cap.

Scopes
| Use | Scope | Status |
|---|---|---|
| (a) publish | `https://www.googleapis.com/auth/youtube.upload` | accepted by videos.insert: verified (short name) |
| (b) Data API stats | `https://www.googleapis.com/auth/youtube.readonly` | [NV] for channels.list/videos.list |
| (b) Analytics | `https://www.googleapis.com/auth/yt-analytics.readonly` | [NV] |
| edit after upload | `youtube` or `youtube.force-ssl` | [NV] for videos.update |

`videos.insert` accepts: `youtube.upload`, `youtube`, `youtube.force-ssl`, `youtubepartner`. Source: videos/insert page below.

## 1.2 Resumable upload
Source: https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol
```
1) START
POST https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet%2Cstatus
Authorization: Bearer <token>
Content-Type: application/json; charset=UTF-8
Content-Length: <json bytes>
X-Upload-Content-Length: <file bytes>
X-Upload-Content-Type: video/*            (or application/octet-stream)
{ video resource }
-> 200, empty body, header Location: <session URI with upload_id>

2) UPLOAD (single PUT recommended)
PUT <session URI>
Authorization, Content-Length: <file bytes>, Content-Type: <same as X-Upload-Content-Type>
-> 201 + video resource (id = video ID)

3) STATUS QUERY
PUT <session URI>   Content-Length: 0   Content-Range: bytes */<TOTAL>
-> 308 + Range: bytes=0-<last received byte, inclusive>     no Range header = nothing received
-> already complete: original completion response again.    Honour Retry-After if present.

4) RESUME
PUT <session URI>   Content-Length: <remaining>   Content-Range: bytes <last+1>-<TOTAL-1>/<TOTAL>
```
| Topic | Rule |
|---|---|
| Chunks (discouraged) | each chunk except the last: multiple of **256 KB** (262,144 B) and all the same size; intermediate = 308, final = 201; take next offset from `Range`, never assume |
| Retry with exponential backoff | 500, 502, 503, 504, dropped connection -> status query, then resume |
| Session expired | 404 on session URI -> start again. No exact lifetime given |
| Permanent | other 4xx/5xx |

The insert page gives the host as `https://youtube.googleapis.com/upload/youtube/v3/videos`; the guide uses `www.googleapis.com`. Both are documented.
[INF] Node fetch treats 308 as a redirect status: set `redirect:'manual'` on PUTs and test it. A streamed body also needs `duplex:'half'`.

## 1.3 Video resource fields
Source: https://developers.google.com/youtube/v3/docs/videos
```json
{ "snippet": { "title":"...", "description":"...", "tags":["a"], "categoryId":"22",
               "defaultLanguage":"en", "defaultAudioLanguage":"en" },
  "status":  { "privacyStatus":"private", "publishAt":"2027-01-05T09:00:00Z",
               "selfDeclaredMadeForKids":false, "containsSyntheticMedia":false,
               "embeddable":true, "license":"youtube", "publicStatsViewable":true },
  "paidProductPlacementDetails": { "hasPaidProductPlacement": false } }
```
(add `paidProductPlacementDetails` to `part` if sent. `defaultAudioLanguage` and category "22" = People & Blogs are [NV].)

| Field | Rule |
|---|---|
| `snippet.title` | <= 100 chars, no `<` `>` |
| `snippet.description` | <= 5,000 **characters**, no `<` `>` |
| `snippet.tags` | 500 chars total incl. separators; a tag with a space costs 2 extra. Tags >100 chars, single-character and duplicate tags are dropped silently |
| `snippet.categoryId` | list via videoCategories.list; required on update of snippet (as is title) |
| `status.privacyStatus` | `public` / `unlisted` / `private`. **Default public** (some uploads may default to private from creator settings) |
| `status.publishAt` | ISO 8601; only with `privacyStatus=private` and never published before; send private again on update; a past time publishes at once |
| `status.selfDeclaredMadeForKids` | writable; returned only to the owner. `madeForKids` is read-only |
| `status.containsSyntheticMedia` | writable on insert/update; echoed in the write response, **not returned by videos.list** |
| `status.embeddable`, `publicStatsViewable` | default true on insert; **reset to false if omitted on an update that includes `status`** |
| `hasPaidProductPlacement` | no longer defaults to false (2026-11-16); set explicitly to declare none |
| `brandPartner` part | `channelId` or `channelHandle`; setting it forces paid placement = true |

Insert params: `part*`, `notifySubscribers` (default true). Metadata-only POST = 400. Source: https://developers.google.com/youtube/v3/docs/videos/insert

Processing poll: `GET /youtube/v3/videos?part=status,processingDetails&id=ID`
- `uploadStatus`: uploaded, processed, failed, rejected, deleted
- `failureReason`: conversion, invalidFile, emptyFile, tooSmall, codec, uploadAborted
- `rejectionReason`: copyright, inappropriate, duplicate, termsOfUse, uploaderAccountSuspended, length, claim, uploaderAccountClosed, trademark, legal
- `processingStatus` (owner only): processing, succeeded, failed, terminated
- `processingFailureReason`: uploadFailed, transcodeFailed, streamingFailed, other

## 1.4 thumbnails.set
- Cost 50 units. Source: https://developers.google.com/youtube/v3/determine_quota_cost
- Max image size **50 MB** (was 2 MB; 2026-09-14). **Shorts thumbnails now supported**, only after processing is complete (2026-11-03). Source: https://developers.google.com/youtube/v3/revision_history
- [NV] `POST https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=ID`, raw image body, `Content-Type: image/jpeg|image/png`; channel must be allowed custom thumbnails (phone verified), else 403.

## 1.5 Shorts
- The videos resource page gives no "is Short" field and no Shorts-specific limits.
- [NV] YouTube classifies automatically: vertical or square and <= 3 minutes. `#Shorts` is not required. There is no insert parameter.

## 1.6 Permalink
- [NV] `https://www.youtube.com/watch?v=<id>`, `https://youtu.be/<id>`, Shorts `https://www.youtube.com/shorts/<id>`. Build from the `id` in the 201 body.

## 1.7 Limits and quota
Source: https://developers.google.com/youtube/v3/determine_quota_cost (updated 2026-12-03) and videos/insert
| Item | Value |
|---|---|
| `videos.insert` | 1 unit, own bucket: 100/day and 100/min per project |
| `search.list` | 1 unit, own bucket: 100/day |
| `videos.batchGetStats` | 1 unit, own bucket: 10,000/day |
| Everything else | shared 10,000 units/day |
| Costs | videos.list 1, channels.list 1, videos.update 50, videos.delete 50, thumbnails.set 50, playlistItems.insert 50, captions.insert 400 |
| Reset | midnight Pacific |
| File | 256 GiB; `video/*` or `application/octet-stream` |

History: ~1600 -> ~100 units (2025-12-04) -> own bucket (2026-06-01).
[NV] Duration: 15 min for unverified channels, 12 h for verified. A separate per-channel daily upload cap also exists (`uploadLimitExceeded`).

## 1.8 Errors
Upload retry rules: 1.2. The insert page only links to a separate errors page, so everything here is **[NV]**:
| HTTP | reason | Action |
|---|---|---|
| 401 | `authError`, `authorizationRequired` | refresh once, retry |
| 401 | `youtubeSignupRequired` | Google account has no channel |
| 403 | `quotaExceeded`, `dailyLimitExceeded` | wait for midnight PT |
| 403 | `rateLimitExceeded`, `userRateLimitExceeded` | backoff |
| 403 | `insufficientPermissions`, `forbidden` | re-consent |
| 400 | `uploadLimitExceeded` | channel cap, retry next day |
| 400 | `invalidTitle`, `invalidDescription`, `invalidTags`, `invalidCategoryId`, `invalidPublishAt` | fix input |
| 5xx | `backendError` | backoff |

Shape [NV]: `{error:{code,message,errors:[{domain,reason,message}],status}}`; branch on `errors[0].reason`.

## 1.9 Stats
Per video: `GET /youtube/v3/videos?part=statistics&id=...` Source: https://developers.google.com/youtube/v3/docs/videos
- `viewCount`, `likeCount`, `commentCount`; `favoriteCount` always 0; `dislikeCount` owner only. **No shares or saves here.**
- `viewCount` counts when playback begins and, since 2026-11-16, includes TV co-views. Expect a step change against older snapshots [INF].

Per channel [NV]: `GET /youtube/v3/channels?part=statistics,snippet&mine=true` -> `subscriberCount` (rounded), `viewCount`, `videoCount`, `hiddenSubscriberCount`. Counts arrive as strings [NV].

Analytics metric names. Source: https://developers.google.com/youtube/analytics/metrics
| Need | Metric |
|---|---|
| views | `views`, `engagedViews` |
| likes / comments / shares | `likes`, `dislikes`, `comments`, `shares` |
| saves | `videosAddedToPlaylists`, `videosRemovedFromPlaylists` (includes Watch Later) |
| followers | `subscribersGained`, `subscribersLost` (with a video filter: watch page only) |
| watch time | `estimatedMinutesWatched`, `averageViewDuration`, `averageViewPercentage` |

Thumbnail impressions/CTR are not on that page.
Query [NV]:
```
GET https://youtubeanalytics.googleapis.com/v2/reports?ids=channel==MINE&startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
    &metrics=views,likes,comments,shares,subscribersGained&dimensions=day&filters=video==ID
-> { columnHeaders:[{name}], rows:[[...]] }      data lags about 1-3 days
```
Reference to open: https://developers.google.com/youtube/analytics/reference/reports/query

## 1.10 Webhooks
- None seen for upload/processing results; poll `videos.list` [INF].
- [NV] WebSub feed for new/updated public videos: hub `https://pubsubhubbub.appspot.com/subscribe`, topic `https://www.youtube.com/feeds/videos.xml?channel_id=<UC...>`.

## 1.11 Approval and cost
Source: https://developers.google.com/youtube/v3/revision_history ; https://developers.google.com/youtube/v3/docs/videos
- 2026-11-02: `videos.insert` uploads from unverified projects are not restricted to private. The `privacyStatus` doc says the same. No separate effective date is given, and the entry does not say whether an audit matters for anything else.
- More quota: Quota Extension Form, https://support.google.com/youtube/contact/yt_api_form
- [NV] Free API. OAuth app verification (sensitive scopes) is a separate process from the API audit.
- [INF] First real run: upload one `unlisted` video and confirm it is not locked to private.

---

# 2. TIKTOK

## 2.1 OAuth
Authorize. Source: https://developers.tiktok.com/doc/login-kit-web
```
GET https://www.tiktok.com/v2/auth/authorize/
  client_key  scope (comma-separated)  redirect_uri  state  response_type=code  disable_auto_auth=0|1
callback: code, scopes, state     or     error, error_description
```
- Redirect URI: max 10, each < 512 chars, absolute, https, static, no query, no `#`, registered. Users can untick scopes, so check the returned `scopes`.
- **PKCE on web: the page does not mention it.** [INF] a Web-type app needs none.
- [NV] Desktop (and mobile) apps require PKCE; **desktop uses HEX(SHA256(verifier))**, not base64url, `code_challenge_method=S256`, verifier 43-128 chars. Page to check: https://developers.tiktok.com/docs/en/login-kit-desktop

Lifetimes. Source: https://developers.tiktok.com/doc/oauth-user-access-token-management
| Token | Life | Field |
|---|---|---|
| access | **2 hours** | `expires_in` |
| refresh | **180 days** | `refresh_expires_in` |

- Schedule from the returned fields, not constants. **Every refresh returns a new refresh token; reusing the old one fails and forces re-authorization.** Persist it atomically and allow one refresh at a time [INF].
- Token calls are server-side only. Store `open_id` and `scope`.

Endpoints: two official pages were opened and neither printed them, so this is **[NV]**:
```
POST https://open.tiktokapis.com/v2/oauth/token/     Content-Type: application/x-www-form-urlencoded
  client_key client_secret code grant_type=authorization_code redirect_uri [code_verifier: desktop/mobile]
  client_key client_secret grant_type=refresh_token refresh_token
  -> open_id scope access_token expires_in refresh_token refresh_expires_in token_type
  URL-decode `code` before sending (URLSearchParams already does)
POST https://open.tiktokapis.com/v2/oauth/revoke/    client_key client_secret token
OAuth errors are flat: { error, error_description, log_id }
```

Scopes
| Use | Scope | Status |
|---|---|---|
| direct post | `video.publish` | verified |
| draft to inbox | `video.upload` | verified |
| collab invites | `video.collab` | verified |
| basic profile | `user.info.basic` | [NV] |
| followers, likes totals | `user.info.stats` | [NV] |
| username, profile link | `user.info.profile` | [NV] |
| video stats | `video.list` | [NV] |

## 2.2 Creator info (call each time the post form renders)
- Must be called before a post; its `privacy_level_options` is the only allowed set. Verified in the direct-post reference and guidelines. `max_video_post_duration_sec` is named in the guidelines.
- [NV] `POST https://open.tiktokapis.com/v2/post/publish/creator_info/query/`, Bearer, JSON content type, empty body, scope `video.publish`, 20/min -> `data.{creator_avatar_url, creator_username, creator_nickname, privacy_level_options[], comment_disabled, duet_disabled, stitch_disabled, max_video_post_duration_sec}`

## 2.3 Direct post video
Source: https://developers.tiktok.com/doc/content-posting-api-reference-direct-post
```
POST https://open.tiktokapis.com/v2/post/publish/video/init/        6/min per user token
Authorization: Bearer <token>
Content-Type: application/json; charset=UTF-8
{ "post_info": { "title":"caption #tag @user", "privacy_level":"SELF_ONLY",
    "disable_duet":false, "disable_stitch":false, "disable_comment":false,
    "video_cover_timestamp_ms":1000,
    "brand_content_toggle":false, "brand_organic_toggle":false, "is_aigc":false },
  "source_info": { "source":"FILE_UPLOAD", "video_size":50000123, "chunk_size":10000000, "total_chunk_count":5 } }
   or "source_info": { "source":"PULL_FROM_URL", "video_url":"https://verified.example.com/v.mp4" }
-> { "data": { "publish_id":"<=64 chars", "upload_url":"FILE_UPLOAD only, valid 1 hour" },
     "error": { "code":"ok", "message":"", "log_id":"" } }
```
| Field | Rule |
|---|---|
| `title` | caption, <= 2,200 UTF-16 units |
| `privacy_level`* | PUBLIC_TO_EVERYONE, MUTUAL_FOLLOW_FRIENDS, FOLLOWER_OF_CREATOR, SELF_ONLY |
| `brand_content_toggle`* | **required**: paid partnership for a third party |
| `brand_organic_toggle`* | **required**: promotes the creator's own business |
| `is_aigc` | AI-generated label |
| `music_sound_info.music_sound_id` | Commercial Music Library track |
| `collab.invitee_username` | 1-5 usernames; needs PUBLIC_TO_EVERYONE and `video.collab` |

Chunks. Source: https://developers.tiktok.com/doc/content-posting-api-media-transfer-guide
```
total_chunk_count = floor(video_size / chunk_size)       1..1000, sent in order
chunk 5-64 MB; final chunk absorbs the remainder, up to 128 MB
video < 5 MB : chunk_size = video_size, count = 1        video > 64 MB : must be chunked
PUT <upload_url>
  Content-Type: video/mp4   Content-Length: <chunk bytes>   Content-Range: bytes FIRST-LAST/TOTAL
```
| PUT status | Meaning |
|---|---|
| 206 | chunk accepted; response `Content-Range` = bytes so far |
| 201 | all received, posting begins |
| 400 / 416 | bad headers or size / range does not match progress |
| 403 / 404 | upload_url expired / no such task |
| 5xx | retry the chunk |

PULL_FROM_URL: https, no redirects, reachable for the whole download, 1 h timeout, up to 100 Mbps. Verify a domain (DNS signature, covers paths) or an exact https URL prefix in the console; host cannot be an IP.
**Guideline: if the video already sits on your server, use PULL_FROM_URL, not FILE_UPLOAD.** That is this app's case.

## 2.4 Draft / inbox upload
- [NV] `POST https://open.tiktokapis.com/v2/post/publish/inbox/video/init/`, scope `video.upload`, body = `source_info` only (no post_info), same response and chunk rules.
- The user gets an inbox notification and finishes the post in the app: status `SEND_TO_USER_INBOX`, then `PUBLISH_COMPLETE`. Verified (status page).
- Pending cap: 5 unposted uploads per user per 24 h -> `spam_risk_too_many_pending_share`. Verified on the photo page for MEDIA_UPLOAD; assumed the same for video [INF].

## 2.5 Photo posts
Source: https://developers.tiktok.com/doc/content-posting-api-reference-photo-post
```
POST https://open.tiktokapis.com/v2/post/publish/content/init/      6/min per user token
{ "media_type":"PHOTO", "post_mode":"DIRECT_POST" | "MEDIA_UPLOAD", "is_aigc":false,
  "post_info": { "title":"<=90", "description":"<=4000", "privacy_level":"SELF_ONLY",
                 "disable_comment":false, "auto_add_music":true,
                 "brand_content_toggle":false, "brand_organic_toggle":false },
  "source_info": { "source":"PULL_FROM_URL", "photo_cover_index":0, "photo_images":["https://..."] } }
-> data.publish_id
```
- **PULL_FROM_URL only**; max 35 images on a verified domain/prefix.
- MEDIA_UPLOAD (scope `video.upload`): leave out `privacy_level`, `disable_comment`, `auto_add_music` and the brand toggles.
- `is_aigc` was reported at the top level of the body here, unlike video, where it is inside `post_info`. Check when coding.
- Images: WebP or JPEG (no PNG), <= 1080p, <= 20 MB each. Source: media transfer guide.

## 2.6 Status
Source: https://developers.tiktok.com/doc/content-posting-api-reference-get-video-status
```
POST https://open.tiktokapis.com/v2/post/publish/status/fetch/      { "publish_id":"..." }      30/min per user token
-> data: status, fail_reason, publicaly_available_post_id[] (their spelling), uploaded_bytes, downloaded_bytes
```
| status | Meaning |
|---|---|
| `PROCESSING_UPLOAD` | receiving file (FILE_UPLOAD) |
| `PROCESSING_DOWNLOAD` | downloading (PULL_FROM_URL) |
| `SEND_TO_USER_INBOX` | draft waiting for the user |
| `PUBLISH_COMPLETE` | posted |
| `FAILED` | see `fail_reason` |

| fail_reason | Retry? |
|---|---|
| `internal` | yes |
| `video_pull_failed`, `photo_pull_failed` | after checking the URL |
| `file_format_check_failed`, `duration_check_failed`, `frame_rate_check_failed`, `picture_size_check_failed` | fix media |
| `spam_risk_too_many_posts` | after 24 h, or post in the app |
| `spam_risk`, `spam_risk_text`, `spam_risk_user_banned_from_posting`, `auth_removed` | no |
| `publish_cancelled` | n/a |

**[INF] `publicaly_available_post_id` is int64 (about 19 digits): plain `JSON.parse` corrupts it.** Take the digits from the raw response text, or use a reviver with `context.source`.

## 2.7 Permalink
- Verified: `publicaly_available_post_id` is filled only for **public** posts after moderation, so SELF_ONLY posts yield no ID or link.
- [INF] Then query the video by ID and use `share_url`.
- [NV] Fallback `https://www.tiktok.com/@<username>/video/<id>` (photos `/photo/<id>`).

## 2.8 Limits
| Item | Value | Source |
|---|---|---|
| Video | MP4 (recommended), WebM, MOV; H.264 (rec.), H.265, VP8, VP9; 23-60 fps; each side 360-4096 px; <= 4 GB | transfer guide |
| Duration | per creator: 3, 5 or 10 min -> obey `max_video_post_duration_sec`; inbox upload max 10 min | transfer guide, guidelines |
| Posts/day | about 15 per creator per 24 h via Direct Post, shared by all API clients | guidelines |
| Users/day | unaudited 5 per 24 h; audited: cap from audit estimates | guidelines |
| Rates | init 6/min, status 30/min, per user token | references |

No aspect ratio rule was reported beyond the pixel range.

## 2.9 Errors (init + status)
| HTTP | code | Action |
|---|---|---|
| 401 | `access_token_invalid` | refresh, retry once |
| 401 | `scope_not_authorized` | re-consent |
| 429 | `rate_limit_exceeded` | wait, retry |
| 5xx | `internal_error` | backoff |
| 403 | `unaudited_client_can_only_post_to_private_accounts` | set the account private and use SELF_ONLY |
| 403 | `privacy_level_option_mismatch` | refetch creator_info |
| 403 | `spam_risk_too_many_posts`, `reached_active_user_cap` | next day |
| 403 | `spam_risk_too_many_pending_share` | user clears drafts |
| 403 | `spam_risk_user_banned_from_posting` | stop |
| 403 | `url_ownership_unverified` | verify domain/prefix |
| 400 | `invalid_param`, `app_version_check_failed` (app 31.8+ for photo drafts) | fix |
| 400 | `invalid_publish_id`, `token_not_authorized_for_specified_publish_id` | wrong ID or user |

Success is `error.code == "ok"`; test that, not only the HTTP status [INF].

## 2.10 Stats
Video object. Source: https://developers.tiktok.com/doc/tiktok-api-v2-video-object
- `id, create_time, cover_image_url (expires in 6 h), share_url, video_description, title, duration, width, height, embed_html, embed_link, like_count, comment_count, share_count, view_count`
- **No saves/favourites field.**

Endpoints [NV]:
```
POST https://open.tiktokapis.com/v2/video/list/?fields=id,share_url,view_count,...    {"max_count":20,"cursor":0}
POST https://open.tiktokapis.com/v2/video/query/?fields=...                           {"filters":{"video_ids":["..."]}}   max 20
GET  https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url,follower_count,following_count,likes_count,video_count
```

## 2.11 Webhooks
- Verified: the guidelines tell clients to poll status or handle status webhooks.
- [NV] Events: `post.publish.complete`, `post.publish.failed`, `post.publish.inbox_delivered`, `post.publish.publicly_available`, `post.publish.no_longer_publicaly_available`, `authorization.removed`. Body `{client_key, event, create_time, user_openid, content}` with `content` a JSON string. Header `TikTok-Signature: t=<ts>,s=<hex>`, where s = HMAC-SHA256(client_secret, `${t}.${rawBody}`). Reply 200 fast; delivery is at-least-once.
- [INF] Build on polling; add webhooks after checking the page.

## 2.12 Required UX and approval
Source: https://developers.tiktok.com/doc/content-sharing-guidelines
| Area | Requirement |
|---|---|
| Creator | fetch creator_info on render; show nickname; block if the creator cannot post now; check duration |
| Privacy | dropdown from `privacy_level_options`, **no default** |
| Interactions | comment/duet/stitch all unticked by default; grey out those the creator disabled; photos show comment only |
| Commercial toggle | off by default. On -> "Your brand" and/or "Branded content"; publishing disabled until one is ticked, with a hover hint |
| Labels shown | Your brand -> "Promotional content"; Branded content or both -> "Paid partnership" |
| Branded + private | not allowed: disable "only me" with a hover hint, or switch visibility and tell the user |
| Consent line | "By posting, you agree to TikTok's Music Usage Confirmation". With Branded content it must also name the Branded Content Policy (exact text on source page) |
| Content | show preview; editable preset text; no added watermark, logo, link or promo text |
| Sending | only after explicit consent; tell the user processing can take minutes |

Mapping [INF]: Your brand -> `brand_organic_toggle`; Branded content -> `brand_content_toggle`; `disable_* = !allowed`.

**Unaudited client**
- Every post is limited to `SELF_ONLY`.
- At most 5 posting users per 24 h.
- Each posting account must be **private** when posting.
- After an audit passes, the owner makes the account public, then sets each post to Everyone.

**Own/internal use**
- Clients must not be test-only or limited to internal/private use, and should target a wide audience. A utility that uploads to accounts you or your team manage is listed as not acceptable.
- [INF] A one-owner app does not qualify. Realistic modes: direct post as SELF_ONLY on a private account, or the draft flow finished by hand in the TikTok app. The guidelines still apply to drafts, and whether unaudited drafts can be published publicly by the user was not confirmed.

Audit: checks Terms of Service compliance; the form asks for usage estimates that set the creator cap. No cost was seen on the pages read. [NV] free; expects a demo video of the full UX and takes days to weeks.
Never put `client_secret` in an open-source repo.

---

# 3. PINTEREST (API v5)

## 3.1 OAuth
Source: https://developers.pinterest.com/docs/getting-started/set-up-authentication-and-authorization/
```
AUTHORIZE GET  https://www.pinterest.com/oauth/?client_id&redirect_uri&response_type=code&scope&state
TOKEN     POST https://api.pinterest.com/v5/oauth/token          (sandbox: https://api-sandbox.pinterest.com/v5/oauth/token)
  Authorization: Basic base64(client_id:client_secret)
  Content-Type: application/x-www-form-urlencoded                [NV]
  grant_type=authorization_code&code=&redirect_uri=
  grant_type=refresh_token&refresh_token=[&scope=subset]
  -> access_token, expires_in 2592000, refresh_token, refresh_token_expires_in, refresh_token_expires_at, scope
REVOKE    POST https://api.pinterest.com/v5/oauth/token/revoke   Basic auth, token=...
```
| Item | Value |
|---|---|
| Access token | 30 days; prefix `pina` |
| Refresh token | 60 days, renewable without limit if refreshed in time; prefix `pinr`. Old 365-day type no longer supported |
| `continuous_refresh=true` | only for apps created before 2025-09-25; newer apps get it automatically |
| Redirect URI | exact match |
| PKCE | not mentioned |
| Revoke | owner needs 2FA (else 401 code 1201); 200 with `null` body; access and refresh tokens are revoked separately |

Scopes (space- or comma-separated)
| Use | Scopes |
|---|---|
| (a) publish | `boards:read boards:write pins:read pins:write` (all four listed on Create Pin) |
| (b) stats | `pins:read user_accounts:read` ([NV] that these suffice for analytics) |
| secret boards | `boards:read_secret boards:write_secret pins:read_secret pins:write_secret` |

## 3.2 Hosts
Source: https://developers.pinterest.com/docs/developer-tools/sandbox/
| | Production | Sandbox |
|---|---|---|
| Host | `https://api.pinterest.com/v5` | `https://api-sandbox.pinterest.com/v5` |
| Tokens | separate, not interchangeable | from the app page (30 days) or via OAuth (refreshable) |
| Visibility | public with Standard access | only you, on your own profile |
| **Video pins** | yes | **cannot be created** |
| Quirk | | list boards may return empty pages with a bookmark: keep paging, use a larger page_size (max 250) |

Do not create sandbox pins on group boards (the owner may be notified).
[NV] Creating a pin on production with Trial access returns 403, code 29. Use the sandbox host while on Trial.

## 3.3 Boards
- Limits: 2,000 boards; 200,000 pins (personal accounts). Source: https://developers.pinterest.com/docs/work-with-organic-content-and-users/create-boards-and-pins/
- [NV] `GET /v5/boards?page_size=250&bookmark=` -> `{items:[{id,name,description,privacy,...}], bookmark}`; `POST /v5/boards {name, description, privacy: PUBLIC|PROTECTED|SECRET}`

## 3.4 Create pin
Source: https://developers.pinterest.com/docs/api/v5/pins-create/ (read directly)
```
POST /v5/pins     Bearer, JSON     rate category: org_write     sandbox: enabled
{ "board_id":"123", "board_section_id":null, "title":"", "description":"", "alt_text":"", "link":"https://...",
  "ai_disclosures": { "values":["AI_MODIFIED"] },
  "media_source": { ... } }
-> 201 (200 also documented)
   id, board_id, board_owner.username, created_at, creative_type, is_owner, is_standard, has_been_promoted,
   media.media_type, media.images{"150x150","400x300","600x","1200x"}{width,height,url},
   pin_metrics{ "90d"{pin_click,impression,clickthrough}, lifetime_metrics{pin_click,impression,clickthrough,reaction,comment} }
```
| Field | Max |
|---|---|
| `title` | 100 |
| `description` | **800** (older references say 500) |
| `alt_text` | 500 |
| `link` | 2,048 |
| `ai_disclosures.values` | example value `AI_MODIFIED`; full enum not captured. Omit when not applicable |

Leave out `is_removable` (true = ad-only pin), `is_standard` (beta) and `sponsor_id` (closed beta).

| media_source.source_type | Fields |
|---|---|
| `image_url` | `url` |
| `image_base64` | `content_type`* (image/jpeg or image/png), `data`* (plain base64, no data: prefix) |
| `multiple_image_urls` | `items`* **2-5** objects, `index` (first card). Item fields `url,title,description,link` [NV] |
| `multiple_image_base64` | `items` with `content_type,data,...` [NV on item fields and count] |
| `video_id` | `media_id`*, plus a cover: `cover_image_url`, or `cover_image_content_type` + `cover_image_data`, or `cover_image_key_frame_time` (integer seconds; past the end = last frame) |
| `pin_url` | exists; fields not captured |

For publishing the user's own new content only, not re-saving others' content.

Video. Source: create-boards-and-pins page
```
1 POST /v5/media {"media_type":"video"}  -> media_id, upload_url, upload_parameters{}
2 POST <upload_url> multipart/form-data: every upload_parameters entry as a field, then the file   NO Bearer header -> 204
     (put `file` last [NV])
3 GET /v5/media/{media_id} until status "succeeded"      (others: registered, processing, failed [NV])
4 POST /v5/pins with media_source {source_type:"video_id", media_id, cover_image_url} -> 201
```
Formats .mp4 .mov .m4v. `creative_type` may read REGULAR until processing ends, then VIDEO. Bad cover URL = 400.

## 3.5 Permalink
- [NV] `https://www.pinterest.com/pin/<id>/`. No URL field appears in the Create Pin response sample.

## 3.6 Limits
| Item | Value | Status |
|---|---|---|
| Text | see 3.4 | verified |
| Rate, Trial | daily, per app, per category; numbers not on page | verified (no numbers) |
| Rate, Standard | per minute, per user, per app; higher | verified (no numbers) |
| Images | <= 20 MB, 2:3 (1000x1500) recommended | [NV] |
| Video | <= 2 GB, 4 s - 15 min, H.264/H.265, 1:1 / 2:3 / 4:5 / 9:16 | [NV] |

Numbers page: https://developers.pinterest.com/docs/reference/rate-limits/ ([NV] responses carry `X-RateLimit-*` headers.)

## 3.7 Errors
| HTTP | Meaning | Action |
|---|---|---|
| 401 code 2 | expired/invalid token | refresh, retry once |
| 401 code 285 | client invalid (revoke) | fix credentials |
| 403 | no permission | check scope, tier, board owner |
| 403 `PINNER_DATA_ACCESS_DENIED` | **apps registered on/after 2026-09-14**, board/pin access for **non-business** users without Pinterest's authorization | use a business account [INF] |
| 400 / 404 | bad data / not found | fix |
| 429 | rate limited | backoff |
| 5xx | [NV] | backoff |

Shape [NV]: `{code:<int>, message}`.

## 3.8 Stats
- Endpoints that exist (API reference navigation): Get Pin analytics (`/docs/api/v5/pins-analytics`), multiple Pin analytics (`/docs/api/v5/multi_pins-analytics`), a `user_account` group.
- Pin analytics are available on Trial and Standard. Source: https://developers.pinterest.com/docs/key-concepts/access-tiers/
- [NV] details:
```
GET /v5/pins/{pin_id}?pin_metrics=true
GET /v5/pins/{pin_id}/analytics?start_date=&end_date=&metric_types=IMPRESSION,SAVE,PIN_CLICK,OUTBOUND_CLICK,TOTAL_COMMENTS,TOTAL_REACTIONS,VIDEO_MRC_VIEW,VIDEO_AVG_WATCH_TIME
    dates YYYY-MM-DD, up to 90 days back
GET /v5/user_account             -> username, account_type, follower_count, following_count, monthly_views, pin_count, board_count
GET /v5/user_account/analytics?start_date=&end_date=
```
Mapping [NV]: views = IMPRESSION (video: VIDEO_MRC_VIEW), likes = TOTAL_REACTIONS, comments = TOTAL_COMMENTS, saves = SAVE, followers = follower_count, no "shares".

## 3.9 Webhooks
- None for organic pins on any page read [NV that none exist]. Poll `GET /v5/media/{id}`.

## 3.10 Access tiers
Source: https://developers.pinterest.com/docs/key-concepts/access-tiers/
| | Trial | Standard |
|---|---|---|
| Pins/boards created | Sandbox entities, visible only to the creator | normal |
| Read boards/pins, pin analytics | yes | yes |

Upgrade: My apps -> Upgrade -> check details -> upload video demo -> submit.
- Demo shows the full OAuth flow and a live API action; terminal or Postman recordings are accepted. Wireframes risk denial.
- **Sole-user apps are not excluded, but must still show the OAuth flow.**
- Public privacy policy on a domain clearly tied to the app; detailed description; no collecting of logins or session cookies; no storing of sensitive information.
- Review time not stated; allow a few days before following up. No pricing on the page ([NV] free).

---

# 4. Adapter cheat sheet
| | YouTube | TikTok | Pinterest |
|---|---|---|---|
| Client auth | body params | body params [NV] | HTTP Basic |
| ID param | client_id | client_key | client_id |
| Scope separator | space | comma | space or comma |
| PKCE on web | optional [NV] | not mentioned | not mentioned |
| Access / refresh life | per `expires_in` / long-lived (7 d in Testing) | 2 h / 180 d | 30 d / 60 d |
| Refresh token rotates | normally no [NV] | **always** | store any new one returned |
| Public posting for one owner today | yes | no (needs an audit this app is unlikely to pass) | after Standard upgrade |
| Native scheduling | `publishAt` | none seen; use own queue | none seen; use own queue |
| Publish result | poll | poll or webhook | synchronous (video: poll media first) |
| Post shares / saves | Analytics only | shares yes, saves no | saves yes [NV], shares no [NV] |

# 5. Open before coding (not reached within budget)
1. TikTok token and revoke endpoint pages, linked from https://developers.tiktok.com/docs/en/oauth-user-access-token-management
2. TikTok creator_info reference, inbox video init reference, webhook events and signature pages
3. https://developers.tiktok.com/docs/en/login-kit-desktop (hex challenge) if the app is registered as Desktop
4. TikTok video/list, video/query and user/info references
5. https://developers.pinterest.com/docs/api/v5/pins-analytics and /docs/api/v5/multi_pins-analytics
6. https://developers.pinterest.com/docs/reference/rate-limits/
7. https://developers.google.com/youtube/analytics/reference/reports/query
8. YouTube errors page, thumbnails.set page, and the last part of the Google web-server page (refresh, PKCE)
