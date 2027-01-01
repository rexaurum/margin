# Meta adapters reference: Facebook Pages / Instagram / Threads

Checked 2026-12-31. 25 of 25 web calls used.

**Labels**
- `[V n]` = read on official page n (source list at the end). Pages were read through a fetch tool that answers from page text, often a stored copy (most with unknown date), so treat exact spelling as "high confidence, smoke-test once".
- `[NV]` = **NOT VERIFIED (from general knowledge)**. Correct as far as known up to about Oct 2026, not seen on an official page in this run.
- `[CONFLICT]` = official pages disagree with each other.

## 0. Versions

| API | Version | Status |
|---|---|---|
| Graph API | **v27.0** | Official blog post titled "Introducing Graph API v27.0", URL dated 2026-11-04, appears in search `[V 1]`. **The post itself could not be opened (2 server errors), so its contents and breaking changes are unknown.** |
| Graph API | v26.0 | Released 2026-07-29; newest in the version table (stored copy of 2026-10-27, before v27) `[V 2]` |
| Graph API | v25.0 | Released 2026-02-18, expires 2028-07-29; used in most current doc examples `[V 2]` |
| Graph API | v24.0 / v23.0 / v22.0 | expire 2028-02-18 / 2027-10-08 / 2027-05-20 `[V 2]` |
| Graph API | **v21.0** | **expires 2027-01-21** (3 weeks away). v20.0 is already expired `[V 2]` |
| Threads API | **v1.0** | the only version in the docs `[V 10,14]` |

Recommendation: one config constant, `v25.0` (matches the examples below) or `v26.0`. Read the v27 changelog before moving to it.
Hosts: `graph.facebook.com`, `graph-video.facebook.com`, `rupload.facebook.com`, `graph.instagram.com`, `api.instagram.com`, `graph.threads.net`.

IDs: keep every id as a **string**. IG and Threads user ids can exceed `Number.MAX_SAFE_INTEGER`; if a token response returns `user_id` as a bare JSON number, `JSON.parse` corrupts it. Take the id from `GET /me` instead, or extract it from the raw text. `[NV]`

---

## 1. FACEBOOK PAGES

### 1.1 OAuth: whole block `[NV]` except where marked
```
authorize   GET https://www.facebook.com/v25.0/dialog/oauth
              client_id, redirect_uri, state, scope (comma list), response_type=code
              (config_id replaces scope if the app uses Facebook Login for Business)
code->token GET https://graph.facebook.com/v25.0/oauth/access_token
              client_id, client_secret, redirect_uri, code
              -> {access_token, token_type, expires_in}                 short, ~1-2 h
long-lived  GET https://graph.facebook.com/v25.0/oauth/access_token
              grant_type=fb_exchange_token, client_id, client_secret, fb_exchange_token=<short>
              -> {access_token, token_type, expires_in}                 ~60 days
page tokens GET https://graph.facebook.com/v25.0/me/accounts?fields=id,name,access_token,tasks
              Page token derived from a LONG-LIVED user token has no expiry date
inspect     GET https://graph.facebook.com/v25.0/debug_token?input_token=<t>&access_token=<APP_ID>|<APP_SECRET>
              -> data.{is_valid,expires_at,data_access_expires_at,scopes}
```
- No refresh endpoint for Facebook: re-run login. Store the Page token (publish + insights) and the long-lived user token (needed for the resumable video upload in 1.2). `[NV]`
- Page token dies on password change, app removal, or loss of Page role. `[NV]`

**Scopes**

| Use | Scopes | Source |
|---|---|---|
| Reels / Stories publish | `pages_show_list,pages_read_engagement,pages_manage_posts`; person needs the `CREATE_CONTENT` task | `[V 5,6]` |
| Feed / photo publish | posts guide lists `pages_manage_engagement,pages_manage_posts,pages_read_engagement,pages_read_user_engagement`; plus `publish_video` for video | `[V 4]` |
| Practical minimum to try first | `pages_show_list,pages_read_engagement,pages_manage_posts` | inference from `[V 5,6]`; add `publish_video` if `/videos` returns a permission error |
| Insights | `read_insights,pages_read_engagement`; person needs the `ANALYZE` task | `[V 8]` |

### 1.2 Publishing (Page access token; params as form body or JSON)

| Type | Call | Params | Response | Label |
|---|---|---|---|---|
| Text | `POST /v25.0/{page_id}/feed` | `message` | `{"id":"<page_post_id>"}` | `[V 4]` |
| Link | same | `link`, optional `message` | same | `[V 4]` |
| Photo by URL | `POST /v25.0/{page_id}/photos` | `url` | `{"id":"<photo_id>","post_id":"<page_post_id>"}` | `[V 4]` |
| Photo local | same, multipart | `source`=file part, `caption`/`message`, `alt_text_custom` | same | `[NV]` |
| Multi photo 1 | same, once per photo | `url` or `source`, `published=false` | `{"id":"<photo_id>"}` | `published=false` `[V 6]` (Stories guide); rest `[NV]` |
| Multi photo 2 | `POST /v25.0/{page_id}/feed` | `message`, `attached_media=[{"media_fbid":"<id1>"},{"media_fbid":"<id2>"}]` | `{"id":"<page_post_id>"}` | **`[NV]`**: current posts guide does not mention `attached_media` |

Native scheduling `[V 4]`: `published=false` + `scheduled_publish_time` (unix seconds or ISO 8601), 10 minutes to **30 days** ahead. For uniform behaviour across platforms, schedule in your own app.

**Video (non-Reel), resumable** `[V 7]`
```
1 POST https://graph.facebook.com/v25.0/{APP_ID}/uploads
       ?file_name=&file_length=<bytes>&file_type=video/mp4&access_token=<USER token>
    -> {"id":"upload:<SESSION>"}
2 POST https://graph.facebook.com/v25.0/upload:<SESSION>
       Authorization: OAuth <USER token>
       file_offset: 0
       body = raw bytes                                   -> {"h":"<handle>"}
  resume: GET same URL with Authorization -> {file_offset}; POST remaining bytes with that file_offset
3 POST https://graph-video.facebook.com/v25.0/{page_id}/videos   (multipart/form-data)
       access_token=<PAGE token>, title, description, fbuploader_video_file_chunk=<handle>
    -> {"id":"<video_id>"}
```
- Steps 1-2 take a **USER** token, step 3 a **PAGE** token.
- Simpler alternative: `file_url=<public url>` on `/videos`. `[NV]` (not on the current guide)
- Whether `/videos` posts are now turned into Reels: guide does not say. Unknown.

**Reels** `[V 5]`
```
1 POST https://graph.facebook.com/v25.0/{page_id}/video_reels   upload_phase=start, access_token
    -> {"video_id":"..","upload_url":"https://rupload.facebook.com/video-upload/v25.0/{video_id}"}
2 POST {upload_url}
    local:  Authorization: OAuth <PAGE token> | offset: 0 | file_size: <bytes> | body = raw bytes
    hosted: Authorization: OAuth <PAGE token> | file_url: https://...
            (robots.txt must allow facebookexternalhit; fbcdn URLs refused)
    -> {"success":true}
    resume: read bytes_transfered (Meta's spelling) from status, POST rest with offset = that value
3 GET  /v25.0/{video_id}?fields=status
    -> status.video_status + uploading_phase / processing_phase / publishing_phase
       each .status = not_started | in_progress | complete, optional .error.message
4 POST /v25.0/{page_id}/video_reels
       access_token, video_id, upload_phase=finish, video_state=PUBLISHED, description, title, [place]
    -> {"success":true}          (no post id in the documented response: keep video_id)
```
Finish is asynchronous: poll step 3 until `publishing_phase.status=complete`.

**Stories** `[V 6]`
```
photo: POST /v25.0/{page_id}/photos         url|source, published=false      -> {id}
       POST /v25.0/{page_id}/photo_stories  photo_id=<id>                    -> {success, post_id}
video: POST /v25.0/{page_id}/video_stories  upload_phase=start               -> {video_id, upload_url}
       POST {upload_url}                    same headers as Reels            -> {success:true}
       GET  /v25.0/{video_id}?fields=status
            video_status = ready | processing | expired | error
            publishing_phase.publish_status = published | not_published, publish_time
       POST /v25.0/{page_id}/video_stories  upload_phase=finish, video_id    -> {success, post_id}
list:  GET  /v25.0/{page_id}/stories        -> [{post_id,status,creation_time,media_type,media_id,url}]
```
A photo or video already used in a published post cannot be reused as a Story.

### 1.3 Permalink
- Feed/photo: `https://www.facebook.com/{page_post_id}` `[V 4]`. Canonical: `GET /v25.0/{page_post_id}?fields=permalink_url` `[NV]`
- Reel/video: `GET /v25.0/{video_id}?fields=permalink_url` (may be relative: prefix `https://www.facebook.com`), fallback `https://www.facebook.com/reel/{video_id}` `[NV]`
- Story: `url` from `GET /{page_id}/stories` `[V 6]`

### 1.4 Limits

| Item | Limit | Label |
|---|---|---|
| Reels per 24 h | 30 API-published, moving window | `[V 5]` |
| Reel video | 9:16; min 540x960, rec. 1080x1920; 24-60 fps; 3-90 s; mp4; H.264/H.265 (VP9/AV1 ok); AAC-LC 48 kHz stereo 128 kbps+ | `[V 5]` |
| Story video | same specs, but **max 60 s** `[CONFLICT]`: same page also says 3-90 s; use 60 | `[V 6]` |
| Story photo | jpeg/bmp/png/gif/tiff, 10 MB max, PNG under 1 MB advised | `[V 6]` |
| Post text | ~63,206 chars | `[NV]` |
| Feed photo | 10 MB; keep multi photo to 10 | `[NV]` |
| Feed video | 10 GB / 240 min | `[NV]` |
| Quota endpoint | none known: count locally | `[NV]` |

### 1.5 Insights (Page token)
`GET /v25.0/{page_id}/insights?metric=a,b&period=day&since=&until=` and `GET /v25.0/{page_post_id}/insights?metric=...` `[V 8]`

Rules `[V 8]`: Page needs **100+ likes**; `since`/`until` window max 90 days; 2 years retained; most metrics refresh about once per 24 h; **Reels interactions not included**; omitting `metric` gives error 3001 / subcode 1504028.

| USE | Period | Label |
|---|---|---|
| `page_media_view` (breakdowns `is_from_ads`, `is_from_followers`) | day | name `[V 9]`, period and `is_from_followers` on Page level `[NV]` |
| `page_total_media_view_unique` (reach) | day | name `[V 9]`, period `[NV]` |
| `page_follows` | day | `[V 8,9]` |
| `page_daily_follows_unique`, `page_daily_unfollows_unique` | day | `[V 8]` |
| `page_post_engagements` | day, week, days_28 | `[V 8]` |
| `page_views_total`, `page_video_views` | day, week, days_28 | `[V 8]` |
| `post_media_view` (breakdowns `is_from_ads`, `is_from_followers`) | lifetime | name/breakdowns `[V 9]`, period `[NV]` |
| `post_total_media_view_unique` (reach) | lifetime | name `[V 9]`, period `[NV]` |
| `post_clicks`, `post_activity_by_action_type` | lifetime | `[V 8]` |
| `post_reactions_like_total`, `post_reactions_love_total` (and wow/haha/sorry/anger) | lifetime | like/love `[V 8]`, others `[NV]` |
| `post_video_views`, `post_video_avg_time_watched`, `post_video_view_time` | lifetime | `[V 8]` |

**DEAD, do not request** `[V 9]`

| Metric | Replacement | Deprecated |
|---|---|---|
| `page_impressions`, `page_impressions_paid` | `page_media_view` (+`is_from_ads`) | 2025-11-15 |
| `post_impressions`, `_paid`, `_organic`, `_fan` | `post_media_view` (+breakdown) | 2025-11-15 |
| `page_fans` | `page_follows` | 2025-11-15 |
| `page_fan_adds`, `page_fan_removes` | none given | 2025-11-15 |
| `page_impressions_unique` | `page_total_media_view_unique` | June 15 |
| `post_impressions_unique` | `post_total_media_view_unique` | June 15 |
| `page_posts_impressions*` | none given | June 15 |
| `page_engaged_users`, `page_consumptions`, `post_activity` | none given | 2024-03-14 |

`[CONFLICT]` The June 15 batch is dated **2025** on the deprecated-metrics page `[V 9]` and **2026** on the insights reference `[V 8]`. Either date is past. The insights reference also still lists `page_impressions*`, `page_fans`, `post_impressions_paid*` as if live. Trust the deprecated list.
Request metrics **one per call, or retry singly on error 100**: one invalid name fails the whole request. `[NV]`

- Follower count: `GET /v25.0/{page_id}?fields=followers_count,fan_count` `[NV]`
- Post counts without insights: `GET /v25.0/{post_id}?fields=shares,comments.summary(true).limit(0),reactions.summary(true).limit(0)` `[NV]`
- Reel metrics: `GET /v25.0/{video_id}/video_insights`; metric names not checked `[NV]`

---

## 2. INSTAGRAM (professional accounts)

### 2.1 Which login

**Margin uses Facebook Login** (since January 2027). New Meta apps are no longer offered “API setup with Instagram login”, and its replacement, Unified login, needs a business portfolio and a different token. Section 2.2 is kept for reference.

| | Instagram Login | **Facebook Login** (used) |
|---|---|---|
| Host | `graph.instagram.com` `[V 3]` | `graph.facebook.com` `[V 3]` |
| Token | Instagram User token | Page token |
| Linked Facebook Page | not needed `[NV]` | required |
| Publish scopes | `instagram_business_basic,instagram_business_content_publish` `[V 3,13]` | `instagram_basic,instagram_content_publish,pages_read_engagement` (+`ads_management,ads_read` if the role comes through Business Manager) `[V 3]` |
| Insights scopes | `instagram_business_basic,instagram_business_manage_insights` `[V 11]` | `instagram_basic,instagram_manage_insights,pages_read_engagement` `[V 11]` |
| **Local file upload (rupload)** | **No, documented as needing Facebook Login for Business** `[V 3]` | Yes, video only `[V 3]` |
| `total_likes/total_comments/total_views` metrics | no `[V 11]` | yes `[V 11]` |
| Insights webhooks | not supported `[V 11]` | `story_insights` `[V 11]` |
| Token upkeep | refresh every <60 days | long-lived Page token `[NV]` |

Facebook Login, as Margin uses it: the same app and dialog as Pages, with `instagram_basic,instagram_content_publish,instagram_manage_insights,pages_show_list,pages_read_engagement`, plus `business_management,ads_read` for Pages owned by a business portfolio. Accounts come from `/me/accounts?fields=…,instagram_business_account{…}`, and calls use the linked Page’s token. Meta’s pages disagree on Page token or User token: the publishing guide says Page, the endpoint references say User. There is no `/me` for the Instagram account, so use its id.

### 2.2 OAuth, Instagram Login `[V 13]`
```
authorize  GET https://www.instagram.com/oauth/authorize
             client_id=<INSTAGRAM app id, not the Facebook app id>
             redirect_uri=<exact match>  response_type=code  state=
             scope=instagram_business_basic,instagram_business_content_publish,instagram_business_manage_insights
             optional: enable_fb_login (default true), force_reauth
  callback   ?code=...#_      strip a trailing "#_"; code single-use, valid 1 h
  denied     ?error=access_denied&error_reason=user_denied&error_description=...
code->short POST https://api.instagram.com/oauth/access_token      (form body)
             client_id, client_secret, grant_type=authorization_code, redirect_uri, code
             -> {"data":[{"access_token","user_id","permissions":"a,b"}]}
             err {"error_type":"OAuthException","code":400,"error_message":"..."}   <- not the Graph error shape
short->long GET https://graph.instagram.com/access_token
             grant_type=ig_exchange_token, client_secret, access_token=<short>
             -> {access_token, token_type:"bearer", expires_in:5183944}      ~60 days
refresh     GET https://graph.instagram.com/refresh_access_token
             grant_type=ig_refresh_token, access_token=<long>
             -> same shape. Token must be >=24 h old, not expired, with instagram_business_basic.
             Not refreshed within 60 days = dead, user must log in again.
```
- Parse defensively: accept both `body.data[0]` and a flat `{access_token,user_id}` (seen in practice). `[NV]`
- Short-lived token lifetime ~1 h. `[NV]`
- Old scopes `business_basic`, `business_content_publish`, ... were deprecated 2025-01-27. `[V 13]`
- The login page's scope list omits `instagram_business_manage_insights`; the insights references require it `[V 11,12]`.
- Account id: `GET https://graph.instagram.com/v25.0/me?fields=user_id,username,account_type,followers_count,media_count` `[NV]`

### 2.3 Publishing: create container -> poll -> publish `[V 3,15]`
```
create  POST https://graph.instagram.com/v25.0/{ig_id}/media            -> {"id":"<container>"}
poll    GET  https://graph.instagram.com/v25.0/{container}?fields=status_code
          IN_PROGRESS | FINISHED | ERROR | EXPIRED (24 h unpublished) | PUBLISHED
publish POST https://graph.instagram.com/v25.0/{ig_id}/media_publish    creation_id=<container>
                                                                        -> {"id":"<ig_media_id>"}
```
Meta advises polling once a minute for up to 5 minutes. Add `status` to `fields` for the readable failure reason `[NV]`. Poll images too, not only video.

| Type | Params on `/media` |
|---|---|
| Image | `image_url`, `caption`, `alt_text`, `user_tags`, `location_id`, `collaborators`; no `media_type` |
| Reel / any single video | `media_type=REELS`, `video_url`, `caption`, `share_to_feed`, `cover_url`, `thumb_offset` (ms `[NV]`), `audio_name`, `collaborators`, `user_tags`, `location_id`, `trial_params` |
| Carousel item | `is_carousel_item=true` + `image_url` (+`alt_text`), or `media_type=VIDEO` + `video_url`. No `caption` on items |
| Carousel parent | `media_type=CAROUSEL`, `children=<id1>,<id2>`, `caption`, `collaborators`, `location_id`, `share_to_feed` |
| Story | `media_type=STORIES` + `image_url` or `video_url`, `user_tags`. No caption `[NV]`, no `alt_text`, no `collaborators` |

- Published Reel/Story shows `media_type=VIDEO`/`IMAGE`; the real type is in `media_product_type`. `[V 3]`
- `trial_params={"graduation_strategy":"MANUAL"|"SS_PERFORMANCE"}` `[V 3]`
- **Media source:** `image_url`/`video_url` must be publicly reachable when Meta fetches it `[V 3]`. Use unguessable paths, no auth or redirect to login, and keep the file up until status is `FINISHED`.
- Local upload, Facebook Login only, video only `[V 3]`: `POST graph.facebook.com/v25.0/{ig_id}/media` with `media_type=REELS&upload_type=resumable`, then `POST https://rupload.facebook.com/ig-api-upload/v25.0/{container}` with headers `Authorization: OAuth <token>`, `offset: 0`, `file_size: <bytes>` + raw body (or `file_url` header) -> `{"success":true,"message":"Upload successful."}`; failure has `debug_info.{retriable,type,message}`.
- **JPEG only** for images (no MPO/JPS) `[V 3]`: convert PNG/WebP/HEIC first.

### 2.4 Permalink `[NV]`
`GET https://graph.instagram.com/v25.0/{ig_media_id}?fields=id,permalink,shortcode,media_type,media_product_type,timestamp`

### 2.5 Limits

| Item | Limit | Label |
|---|---|---|
| Caption | 2,200 chars, 30 hashtags, 20 @ tags | `[V 15]` |
| `alt_text` | 1,000 chars; images only | `[V 15]` |
| Collaborators | 3 | `[V 15]` |
| Image | JPEG, 8 MB, 4:5 to 1.91:1, width 320-1440, sRGB | `[V 15]` |
| Reel | MOV/MP4, 3 s-15 min, **300 MB**, 23-60 fps, max width 1920, 0.01:1-10:1 (9:16 best), H.264/HEVC, 25 Mbps, AAC <=48 kHz, moov atom first, no edit lists | `[V 15]` |
| Reel cover | JPEG, 8 MB | `[V 15]` |
| Story image / video | JPEG 8 MB / 3-60 s, **100 MB** | `[V 15]` |
| Carousel | 2-**10** items; all cropped to the first item's ratio | `[V 3,15]` (the app itself allows 20 `[NV]`) |
| Posts per 24 h | **100**, moving window; carousel counts as 1 `[CONFLICT]`: carousel section of the same page says 50 | `[V 3]` |
| Containers per 24 h | 400 | `[V 15]` |

Quota: `GET /v25.0/{ig_id}/content_publishing_limit` `[V 3]` with `?fields=quota_usage,config` -> `data[0].quota_usage`, `data[0].config.{quota_total,quota_duration}` `[NV]`. **Read `quota_total` instead of hard-coding 50 or 100.**

### 2.6 Insights

**Media** `GET /v25.0/{ig_media_id}/insights?metric=...` `[V 11]`; value at `data[].values[0].value`

| | Metrics |
|---|---|
| FEED | `views,reach,likes,comments,saved,shares,reposts,total_interactions,follows,profile_visits,profile_activity` |
| REELS | `views,reach,likes,comments,saved,shares,reposts,total_interactions,ig_reels_avg_watch_time,ig_reels_video_view_total_time,reels_skip_rate` |
| STORY | `views,reach,replies,shares,reposts,total_interactions,follows,profile_visits,navigation` |
| REELS shared to Facebook | `crossposted_views`; `facebook_views` (all types). Both **error** if the media is not shared to Facebook |
| Removed 2025-04-21 | `impressions` (media after 2024-07-02), `plays`, `clips_replays_count`, `ig_reels_aggregated_all_plays_count`; `video_views` also deprecated |

Notes `[V 11]`: up to 48 h delay; kept 2 years; no insights for media inside an album; missing data = empty array, not 0; Story metrics live 24 h, and values under 5 give error code 10. So poll Stories before expiry. Use a separate metric list per `media_product_type`.

**Account** `GET /v25.0/{ig_id}/insights?metric=..&period=day&metric_type=total_value&since=&until=` `[V 12]`

| Metrics | Notes |
|---|---|
| `views,accounts_engaged,total_interactions,likes,comments,shares,saves,replies,reposts,profile_links_taps` | `period=day`, `metric_type=total_value` -> `data[].total_value.value` |
| `reach` | `total_value` or `time_series` |
| `follows_and_unfollows` | `breakdown=follow_type`; needs 100+ followers |
| `follower_demographics`, `engaged_audience_demographics` | `period=lifetime`, `timeframe=...`, `breakdown=age\|city\|country\|gender`; needs 100+ |
| `impressions` | deprecated -> `views` |

- Spelling trap: media metric is `saved`, account metric is `saves`. `[V 11,12]`
- With no `since/until` it covers the last 24 h `[V 12]`. Max range per call ~30 days `[NV]`.
- `follower_count` is only mentioned as needing 100+ followers and is not in the current metric table `[V 12]`. For a total use `GET /me?fields=followers_count` `[NV]` and store a daily snapshot.

---

## 3. THREADS

### 3.1 OAuth
```
authorize   GET https://threads.net/oauth/authorize                                      [NV]
              client_id=<THREADS app id>, redirect_uri, scope (comma list), response_type=code, state
              (brand domain moved to threads.com; build a config constant for the host)
              strip trailing "#_" from code
code->short POST https://graph.threads.net/oauth/access_token   (form body)              [NV]
              client_id, client_secret, grant_type=authorization_code, redirect_uri, code
              -> {access_token, user_id}
short->long GET https://graph.threads.net/access_token                                   [V 16]
              grant_type=th_exchange_token, client_secret=<THREADS secret>, access_token=<short>
              -> {access_token, token_type:"bearer", expires_in:5183944}
refresh     GET https://graph.threads.net/refresh_access_token                           [V 16]
              grant_type=th_refresh_token, access_token=<long>  -> same shape
```
The page that documents the first two steps failed to load, so test those first.

- Code ~1 h; short token 1 h; long token 60 days; refresh only when >=24 h old, unexpired, with `threads_basic` `[V 16,17]`.
- Permission grants last 90 days, extended by refreshing `[V 17]`. `[CONFLICT]` for private profiles: get-started says the user must re-grant `[V 17]`, the token page says refresh now works `[V 16]`.
- The app has **two id/secret pairs**; Threads uses its own `[V 17]`.
- Scopes `[V 17]`: publish `threads_basic,threads_content_publish`; insights add `threads_manage_insights`; replies `threads_manage_replies`, `threads_read_replies`.

### 3.2 Publishing: create container -> poll -> publish `[V 10,14]`
```
create  POST https://graph.threads.net/v1.0/{user_id}/threads            -> {"id":"<container>"}
poll    GET  https://graph.threads.net/v1.0/{container}?fields=status,error_message
          IN_PROGRESS | FINISHED | ERROR | EXPIRED (24 h) | PUBLISHED      <- field is `status`, not `status_code`
publish POST https://graph.threads.net/v1.0/{user_id}/threads_publish    creation_id=<container>
                                                                         -> {"id":"<media_id>"}
```

| Type | Params |
|---|---|
| Text | `media_type=TEXT`, `text`, optional `link_attachment=<url>` (TEXT only), `gif_attachment` (TEXT only) |
| Image | `media_type=IMAGE`, `image_url`, `text` |
| Video | `media_type=VIDEO`, `video_url`, `text` |
| Carousel item | `media_type=IMAGE\|VIDEO`, `image_url\|video_url`, `is_carousel_item=true` |
| Carousel parent | `media_type=CAROUSEL`, `children=<id1>,<id2>` (2-20), `text` |
| Topic tag | `topic_tag`: 1-50 chars, **no `.` or `&`**, one per post. Without it, the first valid `#tag` in the text is used |
| Also exist `[NV]` | `alt_text`, `reply_control` (`everyone\|accounts_you_follow\|mentioned_only`), `reply_to_id`, `quote_post_id`, `auto_publish_text=true` (TEXT, skips the publish call) |

- Public URL only for media; no local upload documented `[V 10,17]`.
- Meta says wait ~30 s on average before publishing; poll once a minute, max 5 min `[V 10,14]`. For text, polling at 2-3 s intervals first is reasonable.
- `error_message` values `[V 14]`: `FAILED_DOWNLOADING_VIDEO, FAILED_PROCESSING_AUDIO, FAILED_PROCESSING_VIDEO, INVALID_ASPEC_RATIO` (sic)`, INVALID_BIT_RATE, INVALID_DURATION, INVALID_FRAME_RATE, INVALID_AUDIO_CHANNELS, INVALID_AUDIO_CHANNEL_LAYOUT, UNKNOWN`.

### 3.3 Permalink `[NV]`
`GET https://graph.threads.net/v1.0/{media_id}?fields=id,permalink,shortcode,media_type,timestamp,username`

### 3.4 Limits

| Item | Limit | Label |
|---|---|---|
| Text | **500 chars** | number `[NV]`; emoji count as UTF-8 **bytes** `[V 10]`, so `text.length` is wrong |
| Links | 5 unique per post, else create fails with `THREADS_API__LINK_LIMIT_EXCEEDED` (since 2025-12-22) | `[V 10]` |
| Image | JPEG or **PNG**, 8 MB, up to 10:1, width 320-1440, sRGB | `[V 10]` |
| Video | MOV/MP4, up to **5 min**, 1 GB, 23-60 fps, max width 1920, H.264/HEVC, 100 Mbps, AAC <=48 kHz | `[V 10]` |
| Carousel | 2-20, counts as 1 post | `[V 10]` |
| Posts per 24 h | 250; replies 1,000; deletes 100 | `[V 10,14]` |

Quota `[V 14]`: `GET /v1.0/{user_id}/threads_publishing_limit?fields=quota_usage,config,reply_quota_usage,reply_config` -> `data[0].quota_usage`, `data[0].config.{quota_total:250,quota_duration:86400}`

### 3.5 Insights `[V 18]`
- Post: `GET /v1.0/{media_id}/insights?metric=views,likes,replies,reposts,quotes,shares` -> `data[].values[0].value`. Reposts of others (`REPOST_FACADE`) return an empty array.
- Account: `GET /v1.0/{user_id}/threads_insights?metric=...&since=&until=`

| Metric | Read from |
|---|---|
| `views` | `values[].{value,end_time}` (daily series) |
| `likes,replies,reposts,quotes` | `total_value.value` |
| `clicks` | `link_total_values[].{value,link_url}` |
| `followers_count` | `total_value.value`; ignores since/until |
| `follower_demographics` | `total_value`; one `breakdown=country\|city\|age\|gender`; 100+ followers |

`since` before 1712991600 is refused. Default range is yesterday to today.

---

## 4. RATE LIMITS AND ERRORS

**Headers** `[V 19]`
- `X-App-Usage: {"call_count":28,"total_time":25,"total_cputime":25}` (percent)
- `X-Business-Use-Case-Usage: {"<id>":[{"type":"pages|instagram|...","call_count":..,"total_cputime":..,"total_time":..,"estimated_time_to_regain_access":<minutes>}]}`
- Back off above ~80%. Keep calling while throttled and the wait gets longer.

**Budgets per 24 h** `[V 19]`: Pages 4800 x engaged users; Instagram 4800 x impressions; Threads 4800 x impressions (impressions floor 10, so at least 48,000 calls).

Error body: `{"error":{"message","type","code","error_subcode","is_transient","error_user_title","error_user_msg","fbtrace_id"}}` `[NV]`

| Class | Codes | Action | Label |
|---|---|---|---|
| Throttled | 4 (app), 17 (user), 32 (Pages with user token), 613 (custom), **80001** (Pages), **80002** (Instagram) | wait `estimated_time_to_regain_access`, else backoff | `[V 19]` |
| Token dead | **190**; subcodes 463 expired, 460 password changed, 467 invalid, 458 app removed, 459/464 checkpoint; also 102 | mark "reconnect needed", no retry | `[NV]` |
| Permission | 10, 200-299 | no retry; reconnect with scopes | `[NV]` |
| Bad input | 100 | no retry | 100 for Reels missing param `[V 5]`, general `[NV]` |
| Transient | 1, 2, `is_transient:true`, HTTP 5xx | retry with backoff | `[NV]` |
| Policy / duplicate | 368 blocked, 506 duplicate post | no retry | `[NV]` |
| Reels specs | 1363040 ratio, 1363127 resolution, 1363128 duration, 1363129 fps | no retry | `[V 5]` |
| Reels upload | `OffsetInvalidError` (fix offset), `PartialRequestError` (check size), `ProcessingFailedError` (retry, then new session) | as shown | `[V 5]` |
| IG insights | 10 "Not enough viewers..." | treat as no data, **not** a permission fault | `[V 11]` |
| IG container | 9007/2207027 media not ready, 9004/2207052 fetch failed, 9/2207042 daily quota, 2207026 bad video format, 2207020 container expired | first: keep polling; rest: fail or requeue | `[NV]` |

**Never blindly retry a publish call** (`/feed`, `/media_publish`, `/threads_publish`, `finish`) after a timeout: no idempotency key is documented on the pages read. For IG/Threads re-check the container for `PUBLISHED`; for Reels re-check `status`; for feed posts read back recent posts and compare.

---

## 5. WEBHOOKS
- **Not needed for publish results.** All three publish flows have a documented status poll or a synchronous id `[V 3,5,6,14]`. The IG guide does list "a webhooks server" among its setup requirements `[V 3]`, but none of its publish steps use it.
- Useful fields: `story_insights` (final Story numbers; **Facebook Login only**) `[V 11]`. `comments`, `mentions`, `messages` (IG), `feed` (Page), `replies`/`mentions` (Threads) `[NV]`.
- Handshake `[NV]`: `GET callback?hub.mode=subscribe&hub.challenge=<n>&hub.verify_token=<yours>` -> check the token, answer 200 with the raw challenge as plain text.
- Signature `[NV]`: `X-Hub-Signature-256: sha256=<hex HMAC-SHA256(raw body, app secret)>`; compute over raw bytes, compare with `crypto.timingSafeEqual`.

---

## 6. APPROVAL (owner's own accounts only)

| Platform | Works without App Review | Label |
|---|---|---|
| Instagram | **Yes.** Standard Access covers accounts you own or manage that are added to the app in the App Dashboard. Advanced Access is only for accounts you do not own | `[V 13]` |
| Threads | **Yes.** Add the account under App roles > Roles as *Threads Tester*, then accept in the Threads account settings under Website permissions. Testers can grant permissions at any time | `[V 17]` |
| Facebook Pages | Yes, with Standard Access, when the person logging in has a role on the app and the needed task on the Page | `[NV]` |

- **Facebook trap** `[NV]`: posts made while the app is in *Development* mode may be visible only to people with a role on the app. Switch the app to *Live* (needs a privacy policy URL) and check a test post from a logged-out browser.
- Business Verification: only for Advanced Access. `[NV]`
- Cost: no API fee. `[NV]`
- Pages requiring Page Publishing Authorization block publishing until it is completed `[V 3]`.
- Threads for people without an app role: each permission needs App Review and the app must be published `[V 17]`.

---

## 7. SOURCES
Read successfully unless noted.

1. Search result titles only: https://developers.facebook.com/blog/post/2026/11/04/introducing-graph-api-v27-and-marketing-api-v27/ (**page not readable, 2 tries**)
2. https://developers.facebook.com/docs/graph-api/changelog/versions (stored copy 2026-10-27)
3. https://developers.facebook.com/docs/instagram-platform/content-publishing
4. https://developers.facebook.com/docs/pages-api/posts
5. https://developers.facebook.com/docs/video-api/guides/reels-publishing
6. https://developers.facebook.com/docs/page-stories-api
7. https://developers.facebook.com/docs/video-api/guides/publishing
8. https://developers.facebook.com/docs/graph-api/reference/v25.0/insights (stored copy 2026-10-26)
9. https://developers.facebook.com/docs/platforminsights/page/deprecated-metrics
10. https://developers.facebook.com/docs/threads/posts
11. https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights
12. https://developers.facebook.com/docs/instagram-platform/api-reference/instagram-user/insights
13. https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login
14. https://developers.facebook.com/docs/threads/troubleshooting
15. https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media
16. https://developers.facebook.com/docs/threads/get-started/long-lived-tokens
17. https://developers.facebook.com/docs/threads/get-started
18. https://developers.facebook.com/docs/threads/insights
19. https://developers.facebook.com/docs/graph-api/overview/rate-limiting

Failed: https://developers.facebook.com/documentation/development/graph-api/changelog, https://developers.facebook.com/docs/threads/get-started/get-access-tokens-and-permissions

**Not looked up (budget), all `[NV]` above:** Facebook Login OAuth, error-handling reference, webhooks setup, App Review / access levels for Pages, `attached_media`, IG and Threads media-node fields (`permalink`), IG quota response shape, Page Reel metrics.

**Smoke-test order:** (1) Threads authorize + code exchange; (2) Facebook multi photo; (3) permalink on all three; (4) each Page insights metric alone; (5) IG token response shape; (6) Facebook post visible when logged out.
