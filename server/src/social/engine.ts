// Saving posts, and sending them when their time comes.
//
// The rule everything here follows: a post never goes out early, and never twice.
// - Every save says when to post; nothing defaults to "now".
// - Each account's copy is its own row, made once when the post starts, and it
//   records its progress before each step. A restart carries on from there.
// - The one request that makes a post real is marked beforehand. If its answer is
//   lost, the platform is asked what happened before anything is sent again. If
//   the platform can't say, a person decides.

import crypto from 'node:crypto';
import { addDays, blocking, captionFor, deliveryFinal, emptySocial, formatFor, instantToLocal, localToInstant, MAX_AHEAD_MS, mediaFor, occurrences, perOf, PLATFORM, platformName, seriesText, socialEditable, socialName, socialProblems, statusOf, todayIn, type DeliveryStatus, type Platform, type SocialContent, type SocialDelivery, type SocialPost, type SocialPostStatus, type SocialSeries } from '@margin/shared';
import type { DB } from '../db';
import type { Accounts, Log } from './accounts';
import { SocialError } from './http';
import type { Media } from './media';
import type { Job, Outcome, PlatformApi, Settled } from './platforms';

export class Refuse extends Error { constructor(readonly status: number, message: string) { super(message); } }
export type When = { kind: 'draft'; at?: string | null } | { kind: 'now' } | { kind: 'at'; at: string };
interface PostRow { id: string; user_id: string; data: string; status: SocialPostStatus; scheduled_at: number | null; tz: string; series_id: string | null; by_whom: SocialPost['by']; edited: number; created_at: string; updated_at: string }
interface Row { id: string; post_id: string; user_id: string; account_id: string; platform: Platform; name: string; status: DeliveryStatus; attempts: number; next_at: number; state: string; remote_id: string | null; url: string | null; error: string | null; note: string | null; started_at: number | null; finished_at: number | null }

const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN, DAY = 24 * HOUR;
/** later than this, a post might no longer make sense, so a person decides */
export const LATE_MS = 3 * HOUR;
const BACKOFF = [1 * MIN, 5 * MIN, 15 * MIN, 45 * MIN, 2 * HOUR];
/** the free machine has 256 MB. Uploads are the heavy part; a long one mustn't hold up the rest. */
const AT_ONCE = 4, UPLOADS = 2;
/** a post that has waited this long (limits, trouble) asks instead of turning up a day late */
const TOO_LONG = 26 * HOUR;
const AHEAD_DAYS = 14;

export function createEngine(d: { db: DB; accounts: Accounts; media: Media; apis: Record<Platform, PlatformApi>; now: () => number; log: Log; notify: (uid: string, ok: boolean, n: { title: string; body: string; tag: string; url: string }) => void }) {
  const { db, accounts, media, now } = d, iso = (t = now()) => new Date(t).toISOString();
  const content = (r: { data: string }): SocialContent => { const e = emptySocial(), c = JSON.parse(r.data); return { ...e, ...c, youtube: { ...e.youtube, ...c.youtube }, tiktok: { ...e.tiktok, ...c.tiktok } }; };
  const post = (uid: string, id: string) => db.prepare('SELECT * FROM social_posts WHERE id=? AND user_id=?').get(id, uid) as PostRow | undefined;
  const parts = (id: string) => db.prepare('SELECT * FROM social_deliveries WHERE post_id=? ORDER BY rowid').all(id) as Row[];
  const viewPart = (r: Row): SocialDelivery => ({ id: r.id, accountId: r.account_id, platform: r.platform, name: r.name, status: r.status, attempts: r.attempts, remoteId: r.remote_id, url: r.url, error: r.error, note: r.note, nextAt: deliveryFinal(r.status) ? null : iso(r.next_at), finishedAt: r.finished_at ? iso(r.finished_at) : null });
  const view = (r: PostRow, ps = parts(r.id)): SocialPost => ({ ...content(r), id: r.id, status: r.status, scheduledAt: r.scheduled_at ? iso(r.scheduled_at) : null, tz: r.tz, seriesId: r.series_id, by: r.by_whom, deliveries: ps.map(viewPart), createdAt: r.created_at, updatedAt: r.updated_at });
  function list(uid: string, past = 200): SocialPost[] {
    const rs = db.prepare(`SELECT * FROM social_posts WHERE user_id=? AND status NOT IN ('posted','partial','failed') UNION ALL SELECT * FROM (SELECT * FROM social_posts WHERE user_id=? AND status IN ('posted','partial','failed') ORDER BY scheduled_at DESC LIMIT ?)`).all(uid, uid, past) as PostRow[];
    const by = new Map<string, Row[]>();
    for (const x of db.prepare('SELECT * FROM social_deliveries WHERE user_id=? ORDER BY rowid').all(uid) as Row[]) by.set(x.post_id, [...(by.get(x.post_id) || []), x]);
    return rs.map((r) => view(r, by.get(r.id) || []));
  }
  const problems = (uid: string, c: SocialContent) => socialProblems(c, accounts.list(uid), media.pick(uid, [...new Set([...c.media, ...Object.values(c.per).flatMap((p) => p.media || [])])]));

  // --- saving -------------------------------------------------------------------
  function tidy(uid: string, c: SocialContent, draft: boolean): SocialContent {
    const mine = new Set(accounts.rows(uid).map((a) => a.id)), chosen = [...new Set(c.accounts)].filter((a) => !draft || mine.has(a));
    return { ...c, accounts: chosen, per: Object.fromEntries(Object.entries(c.per).filter(([k, v]) => mine.has(k) && Object.keys(v).length)) };
  }
  function instant(when: When): number | null {
    if (when.kind === 'now') return now();
    if (when.kind === 'draft' && !when.at) return null;
    const t = Date.parse(when.at!);
    if (!Number.isFinite(t)) throw new Refuse(400, 'Choose a day and time.');
    if (when.kind === 'at' && t < now() - 30 * SEC) throw new Refuse(400, 'That time has passed. Choose a later one, or use Post now.');
    if (t - now() > MAX_AHEAD_MS) throw new Refuse(400, 'Choose a time within the next year.');
    return t;
  }
  function save(uid: string, id: string, c: SocialContent, when: When, tz: string, seen: string | null, by: SocialPost['by'] = 'person'): SocialPost {
    const old = post(uid, id);
    if (!old && db.prepare('SELECT 1 FROM social_posts WHERE id=?').get(id)) throw new Refuse(404, 'Not found');
    if ((old?.updated_at ?? null) !== seen) throw new Refuse(409, 'This post was changed somewhere else. Reopen it to see the latest version.');
    if (old && !socialEditable(old.status)) throw new Refuse(409, 'This post has already started going out.');
    const at = instant(when), tidied = tidy(uid, c, when.kind === 'draft');
    if (when.kind !== 'draft') { const bad = blocking(problems(uid, tidied)); if (bad.length) throw new Refuse(400, bad.map((p) => p.text).join(' ')); }
    const stamp = old && iso() <= old.updated_at ? iso(Date.parse(old.updated_at) + 1) : iso();
    db.prepare(`INSERT INTO social_posts (id,user_id,data,status,scheduled_at,tz,by_whom,created_at,updated_at) VALUES (@id,@uid,@data,@status,@at,@tz,@by,@stamp,@stamp)
      ON CONFLICT(id) DO UPDATE SET data=excluded.data, status=excluded.status, scheduled_at=excluded.scheduled_at, tz=excluded.tz, edited=1, updated_at=excluded.updated_at, by_whom=CASE WHEN excluded.status='draft' THEN excluded.by_whom ELSE by_whom END`)
      .run({ id, uid, data: JSON.stringify(tidied), status: when.kind === 'draft' ? 'draft' : 'scheduled', at, tz, by, stamp });
    return view(post(uid, id)!);
  }
  function saveMany(uid: string, items: { id: string; content: SocialContent; at: string | null; draft?: boolean }[], tz: string): number {
    db.transaction(() => items.forEach((x, i) => { try { save(uid, x.id, x.content, x.at && !x.draft ? { kind: 'at', at: x.at } : { kind: 'draft', at: x.at }, tz, null); } catch (e) { throw e instanceof Refuse ? new Refuse(e.status, `Post ${i + 1}: ${e.message}`) : e; } }))();
    return items.length;
  }
  /** what an assistant prepared, as the person saw it, goes ahead at its planned time. Anything that changed since has to be looked at again. */
  function approve(uid: string, items: { id: string; updatedAt: string }[]): { approved: string[]; held: { id: string; error: string }[] } {
    const approved: string[] = [], held: { id: string; error: string }[] = [];
    for (const x of items) {
      try {
        const r = post(uid, x.id);
        if (!r || r.status !== 'draft') throw new Refuse(409, 'This post isn’t waiting any more.');
        if (!r.scheduled_at) throw new Refuse(400, 'Choose a day and time first.');
        save(uid, r.id, content(r), { kind: 'at', at: iso(r.scheduled_at) }, r.tz, x.updatedAt);
        d.log(uid, 'info', `You approved “${socialName(content(r))}”.`, { postId: r.id });
        approved.push(r.id);
      } catch (e) { if (!(e instanceof Refuse)) throw e; held.push({ id: x.id, error: e.message }); }
    }
    return { approved, held };
  }
  /** posts an assistant prepared for a certain time. They stay drafts, which never go out, until someone approves them. */
  const asking = (uid: string) => (db.prepare(`SELECT * FROM social_posts WHERE user_id=? AND status='draft' AND by_whom='assistant' AND scheduled_at>? ORDER BY scheduled_at`).all(uid, now()) as PostRow[]).map((r) => view(r, []));
  /** a new time, nothing else */
  function move(uid: string, id: string, at: string, seen: string | null): SocialPost {
    const r = post(uid, id);
    if (!r) throw new Refuse(404, 'Not found');
    if (seen !== null && r.updated_at !== seen) throw new Refuse(409, 'This post was changed somewhere else. Try again.');
    if (r.status !== 'scheduled' && r.status !== 'draft') throw new Refuse(409, r.status === 'missed' ? 'Open this post to choose what to do with it.' : 'This post has already started going out.');
    const t = instant({ kind: 'at', at });
    db.prepare(`UPDATE social_posts SET scheduled_at=?, edited=1, updated_at=? WHERE id=? AND status IN ('scheduled','draft')`).run(t, iso(Math.max(now(), Date.parse(r.updated_at) + 1)), id);
    return view(post(uid, id)!);
  }
  /** the same clock time on another day, so a daylight-saving change doesn't move it */
  function shift(uid: string, ids: string[], days: number) {
    db.transaction(() => { for (const id of ids) { const r = post(uid, id); if (!r?.scheduled_at) continue; const l = instantToLocal(r.scheduled_at, r.tz); move(uid, id, iso(localToInstant(addDays(l.date, days), l.time, r.tz)), null); } })();
  }
  function remove(uid: string, id: string) {
    const r = post(uid, id);
    if (!r) return;
    if (r.status === 'publishing') throw new Refuse(409, 'This post is going out right now. Stop it first.');
    if (r.series_id) { // so changing the series doesn't bring it back
      const s = db.prepare('SELECT data FROM social_series WHERE id=?').get(r.series_id) as { data: string } | undefined; if (s) { const x = JSON.parse(s.data); db.prepare('UPDATE social_series SET data=? WHERE id=?').run(JSON.stringify({ ...x, skips: [...(x.skips || []), id].slice(-60) }), r.series_id); } }
    db.prepare('DELETE FROM social_posts WHERE id=?').run(id);
  }
  function duplicate(uid: string, id: string): SocialPost {
    const r = post(uid, id);
    if (!r) throw new Refuse(404, 'Not found');
    return save(uid, crypto.randomUUID(), content(r), { kind: 'draft' }, r.tz, null);
  }

  // --- repeating posts --------------------------------------------------------------
  interface SeriesRow { id: string; user_id: string; data: string; active: number; made_to: string | null; updated_at: string }
  const viewSeries = (r: SeriesRow): SocialSeries => { const { skips: _, ...x } = JSON.parse(r.data); return { ...x, content: content({ data: JSON.stringify(x.content) }), id: r.id, active: !!r.active, updatedAt: r.updated_at }; };
  const series = (uid: string) => (db.prepare('SELECT * FROM social_series WHERE user_id=? ORDER BY updated_at DESC').all(uid) as SeriesRow[]).map(viewSeries);
  const clearAhead = (id: string, edited = false) => db.prepare(`DELETE FROM social_posts WHERE series_id=? AND status='scheduled' AND edited<=? AND scheduled_at>?`).run(id, Number(edited), now());
  function saveSeries(uid: string, id: string, s: Omit<SocialSeries, 'id' | 'updatedAt'>) {
    const old = db.prepare('SELECT * FROM social_series WHERE id=?').get(id) as SeriesRow | undefined;
    if (old && old.user_id !== uid) throw new Refuse(404, 'Not found');
    if (s.active) { const bad = [...new Set((s.variants.some((v) => v.trim()) ? s.variants.filter((v) => v.trim()) : ['']).flatMap((_, i) => blocking(problems(uid, seriesText(s, i))).map((p) => p.text)))]; if (bad.length) throw new Refuse(400, bad.join(' ')); }
    const { active, ...data } = s;
    db.transaction(() => {
      clearAhead(id, !active); // pausing stops all of them, also the ones changed by hand
      db.prepare('INSERT INTO social_series (id,user_id,data,active,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data, active=excluded.active, made_to=NULL, updated_at=excluded.updated_at')
        .run(id, uid, JSON.stringify({ ...data, content: tidy(uid, s.content, false), skips: old ? JSON.parse(old.data).skips || [] : [] }), Number(active), iso());
    })();
    makeSeries();
  }
  function removeSeries(uid: string, id: string) { if (db.prepare('SELECT 1 FROM social_series WHERE id=? AND user_id=?').get(id, uid)) { clearAhead(id); db.prepare('UPDATE social_posts SET series_id=NULL WHERE series_id=?').run(id); db.prepare('DELETE FROM social_series WHERE id=?').run(id); } }
  /** repeating posts exist as ordinary ones two weeks ahead, so they can be seen, moved and edited */
  function makeSeries() {
    for (const r of db.prepare('SELECT * FROM social_series WHERE active=1').all() as SeriesRow[]) {
      const s = viewSeries(r), skips = new Set<string>(JSON.parse(r.data).skips || []), today = todayIn(s.tz, now()), end = addDays(today, AHEAD_DAYS), to = s.until && s.until < end ? s.until : end;
      const from = r.made_to && r.made_to >= today ? addDays(r.made_to, 1) : today;
      db.transaction(() => {
        for (const date of from <= to ? occurrences(s.rule, s.start, from, to, 60) : []) {
          const id = `${s.id}-${date}`, at = localToInstant(date, s.time, s.tz);
          if (at < now() + MIN || skips.has(id)) continue;
          const nth = occurrences(s.rule, s.start, s.start, date, 5000).length - 1;
          db.prepare(`INSERT OR IGNORE INTO social_posts (id,user_id,data,status,scheduled_at,tz,series_id,by_whom,created_at,updated_at) VALUES (?,?,?,'scheduled',?,?,?,'series',?,?)`).run(id, r.user_id, JSON.stringify(seriesText(s, nth)), at, s.tz, s.id, iso(), iso());
        }
        db.prepare('UPDATE social_series SET made_to=? WHERE id=?').run(end, r.id);
      })();
    }
  }

  // --- sending --------------------------------------------------------------------
  const set = (id: string, f: Partial<Row>) => { const k = Object.keys(f); db.prepare(`UPDATE social_deliveries SET ${k.map((x) => `${x}=@${x}`).join(', ')} WHERE id=@id`).run({ ...f, id }); };
  function fire() {
    for (const r of db.prepare(`SELECT * FROM social_posts WHERE status='scheduled' AND scheduled_at<=? ORDER BY scheduled_at LIMIT 50`).all(now()) as PostRow[]) {
      if (now() - r.scheduled_at! > LATE_MS) {
        db.prepare(`UPDATE social_posts SET status='missed', updated_at=? WHERE id=? AND status='scheduled'`).run(iso(), r.id);
        d.log(r.user_id, 'warn', `“${socialName(content(r))}” missed its time because the server was off. Nothing was sent.`, { postId: r.id });
        d.notify(r.user_id, false, { title: 'A post missed its time', body: `${socialName(content(r))}. Open it to send it now or choose another time.`, tag: `social:${r.id}`, url: `/studio/${r.id}` });
        continue;
      }
      db.transaction(() => {
        if (!db.prepare(`UPDATE social_posts SET status='publishing', updated_at=? WHERE id=? AND status='scheduled'`).run(iso(), r.id).changes) return;
        const c = content(r), mine = new Map(accounts.rows(r.user_id).map((a) => [a.id, a])), bad = blocking(problems(r.user_id, c));
        for (const id of c.accounts) {
          const a = mine.get(id), why = !a ? 'This account was disconnected.' : bad.filter((p) => p.accountId === id).map((p) => p.text).join(' ');
          db.prepare('INSERT OR IGNORE INTO social_deliveries (id,post_id,user_id,account_id,platform,name,status,next_at,error,finished_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(crypto.randomUUID(), r.id, r.user_id, id, a?.platform || 'facebook', a?.name || 'A disconnected account', why ? 'failed' : 'queued', now(), why || null, why ? now() : null);
        }
      })();
      settlePost(r.id);
    }
  }
  /** once every account has an answer, the post does too */
  function settlePost(id: string) {
    const r = db.prepare('SELECT * FROM social_posts WHERE id=?').get(id) as PostRow | undefined;
    if (!r || r.status !== 'publishing') return;
    const ps = parts(id), s = statusOf(ps);
    if (s === 'publishing') return;
    db.prepare('UPDATE social_posts SET status=?, updated_at=? WHERE id=?').run(s, iso(), id);
    const ok = ps.filter((p) => p.status === 'posted'), unsure = ps.filter((p) => p.status === 'unsure'), todo = ok.filter((p) => p.note?.includes('inbox')), n = (k: number) => `${k} account${k === 1 ? '' : 's'}`, name = socialName(content(r));
    d.log(r.user_id, s === 'posted' ? 'info' : 'error', `“${name}”: ${ok.length} of ${n(ps.length)} posted.`, { postId: id });
    d.notify(r.user_id, s === 'posted', {
      title: s === 'posted' ? (todo.length ? 'Finish your post in TikTok' : `Posted to ${n(ps.length)}`) : unsure.length ? 'A post needs checking' : ok.length ? `${ps.length - ok.length} of ${n(ps.length)} failed` : 'A post didn’t go out',
      body: s === 'posted' ? name : `${name}. ${(unsure[0] || ps.find((p) => p.status === 'failed'))?.error || ''}`.slice(0, 200), tag: `social:${id}`, url: `/studio/${id}` });
  }
  function finish(r: Row, status: 'posted' | 'failed' | 'unsure', f: Partial<Row>) {
    set(r.id, { status, finished_at: now(), next_at: 0, error: null, note: null, ...f });
    d.log(r.user_id, status === 'posted' ? 'info' : 'error', `${r.name} on ${platformName(r.platform)}: ${status === 'posted' ? 'posted' : f.error}`, { postId: r.post_id, accountId: r.account_id });
    settlePost(r.post_id);
  }

  async function run(r: Row) {
    const p = db.prepare('SELECT * FROM social_posts WHERE id=?').get(r.post_id) as PostRow | undefined, a = accounts.row(r.account_id);
    if (!p) return;
    const state: Record<string, any> = JSON.parse(r.state), t0 = now(), started = r.started_at || t0;
    /** it may already be out there, so "not posted" would be a guess, and trying again a second post */
    const risky = () => !!(state.commit || state.sent);
    const fail = (error: string) => (risky() ? finish(r, 'unsure', { error: `This may have gone out. ${error}` }) : finish(r, 'failed', { error }));
    if (!a) return fail('This account was disconnected.');
    const save = (f: Record<string, any>) => { Object.assign(state, f); set(r.id, { state: JSON.stringify(state) }); };
    const wait = (ms: number, f: Partial<Row> = {}) => set(r.id, { next_at: now() + ms, ...f });
    if (!risky()) {
      if (t0 - r.next_at > LATE_MS || t0 - (state.asked || p.scheduled_at || t0) > TOO_LONG) return fail('It couldn’t go out near its time, so Margin didn’t send it. Try again if you still want it out.');
      if (a.paused) return finish(r, 'failed', { error: `${a.name} is paused in Accounts.` });
      if ((a.cooldown_until || 0) > t0) return wait(a.cooldown_until! - t0, { note: `Waiting: ${platformName(a.platform)} asked for a pause.` });
      const cap = PLATFORM[a.platform].daily, recent = db.prepare(`SELECT finished_at FROM social_deliveries WHERE account_id=? AND status='posted' AND finished_at>? ORDER BY finished_at DESC LIMIT ?`).all(a.id, t0 - DAY, cap) as { finished_at: number }[];
      if (recent.length >= cap) return wait(recent[recent.length - 1].finished_at + DAY - t0 + MIN, { note: `Waiting: ${cap} posts in a day is the limit for ${platformName(a.platform)}.` });
    }
    set(r.id, { status: 'working', started_at: started, note: null });
    try {
      const c = content(p), account = await accounts.use(a.id), ids = mediaFor(c, a.id), files = media.pick(p.user_id, ids);
      if (!risky() && (files.length !== ids.length || files.some((m) => !m.ready))) return fail('The media for this post is no longer in the library. Add it again.');
      const job: Job = {
        ...accounts.ctx, account, app: accounts.app(a.platform), content: c, media: files, state, save, startedAt: started, board: perOf(c, a.id).board,
        text: captionFor(c, a), format: formatFor(c, a, files), thumbnail: c.youtube.thumbnail ? media.pick(p.user_id, [c.youtube.thumbnail]).find((m) => m.ready && m.kind === 'image') : undefined,
        claimed: (id) => !!db.prepare('SELECT 1 FROM social_deliveries WHERE account_id=? AND remote_id=? AND id<>?').get(a.id, id, r.id),
        async commit(go) { if (stopping.has(r.id)) throw new SocialError('failed', 'You stopped this before it was sent.'); save({ commit: now() }); try { return await go(); } catch (e) { if (e instanceof SocialError && e.kind !== 'lost') save({ commit: undefined }); throw e; } },
        address(m, v) { const u = media.publicAddress(m, v); if (!u) throw new SocialError('refused', `${platformName(a.platform)} fetches media from your server, so Margin needs a public https address (MARGIN_PUBLIC_URL).`); return u; },
      };
      const api = d.apis[a.platform];
      let out: Outcome | undefined;
      if (state.commit) {
        const s: Settled = await api.settle(job);
        if (s === 'unknown') return finish(r, 'unsure', { error: `${platformName(a.platform)} didn’t confirm this, and Margin can’t check. Look at the account before sending it again.` });
        if (s === 'absent' || s === 'unseen') {
          const age = now() - state.commit, need = s === 'unseen' && state.looked ? 6 * MIN : 2 * MIN; // it can take a moment to show up, and lists lag
          if (age < need) return wait(need - age + SEC, { note: 'Checking whether it went out.' });
          if (s === 'unseen' && !state.looked) { save({ looked: true }); return wait(Math.max(4 * MIN, 6 * MIN - age) + SEC, { note: 'Checking whether it went out.' }); }
          save({ commit: undefined, looked: undefined });
        } else out = s;
      }
      if (!out && !state.sent) await media.bring(job.media); // from Google Drive, only now that it's needed
      out ??= await api.publish(job);
      if ('done' in out) return finish(r, 'posted', { remote_id: out.remoteId, url: out.url || null, note: out.note || null, state: '{}' });
      const since = state.waiting || now();
      if (now() - since > 3 * HOUR) return risky() ? finish(r, 'unsure', { error: `${platformName(a.platform)} never said whether this finished. Look at the account before sending it again.` }) : fail(`${platformName(a.platform)} never finished processing the media.`);
      save({ commit: undefined, waiting: since });
      return wait(out.wait, { status: 'waiting', error: null });
    } catch (e) {
      const known = e instanceof SocialError, kind = known ? e.kind : 'lost', text = known ? e.message : 'Something went wrong in Margin.';
      if (!known) console.error('[margin] social delivery failed', (e as Error).message);
      if (kind === 'failed') return finish(r, 'failed', { error: text }); // the platform's own word on this post
      if (kind === 'refused') return fail(text);
      if (kind === 'auth') {
        if (state.renewed) { accounts.ended(a, text); return fail(`${text} Connect it again in Accounts, then try again.`); }
        try { await accounts.use(a.id, true); } catch (x) { if (x instanceof SocialError && x.kind !== 'lost') return fail(`${x.message} Connect it again in Accounts, then try again.`); }
        save({ renewed: true });
        return wait(SEC, { status: 'queued' });
      }
      if (kind === 'rate') {
        if (now() - started > 2 * DAY) return fail(text);
        const ms = (known && e.retryMs) || 15 * MIN;
        db.prepare('UPDATE social_accounts SET cooldown_until=? WHERE id=?').run(now() + ms, a.id);
        d.log(r.user_id, 'warn', `${a.name} on ${platformName(a.platform)}: ${text}`, { postId: r.post_id, accountId: a.id });
        return wait(ms, { status: 'queued', note: `Waiting: ${text}` });
      }
      if (state.commit) {
        const tries = (state.checks || 0) + 1;
        save({ checks: tries });
        if (tries > 8) return finish(r, 'unsure', { error: `${platformName(a.platform)} didn’t confirm this. Look at the account before sending it again.` });
        return wait(Math.min(tries * MIN, 10 * MIN), { status: 'working', note: 'Checking whether it went out.' });
      }
      const n = r.attempts + 1;
      if (n > BACKOFF.length) return fail(`${text} Margin tried ${n} times.`);
      d.log(r.user_id, 'warn', `${a.name} on ${platformName(a.platform)}: ${text} Trying again.`, { postId: r.post_id, accountId: a.id });
      return wait(BACKOFF[n - 1], { status: state.sent ? 'waiting' : 'queued', attempts: n, note: `${text} Trying again soon.` });
    }
  }
  const running = new Map<string, Promise<unknown>>(), uploading = new Set<string>(), stopping = new Set<string>();
  const heavy = (r: Row) => r.status !== 'waiting' && !['facebook', 'instagram', 'threads'].includes(r.platform) && !!db.prepare(`SELECT 1 FROM social_posts p JOIN social_media m ON instr(p.data, m.id) WHERE p.id=? AND m.kind='video'`).get(r.post_id);
  /** start whatever is due and fits; each one that ends makes room for the next */
  function pump() {
    fire();
    for (const r of db.prepare(`SELECT * FROM social_deliveries WHERE status IN ('queued','working','waiting') AND next_at<=? ORDER BY next_at LIMIT 60`).all(now()) as Row[]) {
      if (running.size >= AT_ONCE) break;
      if (running.has(r.id)) continue;
      const big = heavy(r);
      if (big && uploading.size >= UPLOADS) continue;
      if (big) uploading.add(r.id);
      running.set(r.id, run(r).catch((e) => { console.error('[margin] social delivery crashed', (e as Error).message); set(r.id, { next_at: now() + 5 * MIN }); }).finally(() => { running.delete(r.id); uploading.delete(r.id); stopping.delete(r.id); try { pump(); } catch (e) { console.error('[margin] social queue failed', (e as Error).message); } }));
    }
  }
  /** the same, and wait until nothing is running (tests) */
  async function tick(): Promise<void> { pump(); while (running.size) await Promise.race(running.values()); }

  /** check: look again at ones that may have gone out. sendAgain: a person has looked, and they aren't there. */
  function retry(uid: string, id: string, only: string[] | null, sendAgain: boolean, check = false) {
    const r = post(uid, id);
    if (!r || !['partial', 'failed', 'publishing'].includes(r.status)) throw new Refuse(404, 'There’s nothing to try again.');
    const go = parts(id).filter((p) => (!only || only.includes(p.id)) && (check ? p.status === 'unsure' : p.status === 'failed' || (p.status === 'unsure' && sendAgain)) && !running.has(p.id));
    if (!go.length) throw new Refuse(409, 'There’s nothing to try again.');
    db.transaction(() => {
      for (const p of go) { const { checks: _c, renewed: _r, waiting: _w, looked: _l, ...old } = JSON.parse(p.state); set(p.id, { status: check ? 'waiting' : 'queued', attempts: 0, next_at: now(), state: JSON.stringify(check ? old : { asked: now(), ...(p.status === 'unsure' ? { again: true } : {}) }), error: null, note: null, started_at: check ? p.started_at : null, finished_at: null }); }
      db.prepare(`UPDATE social_posts SET status='publishing', updated_at=? WHERE id=?`).run(iso(), id);
    })();
    d.log(uid, 'info', `${check ? 'Checking' : 'Trying'} “${socialName(content(r))}” again.`, { postId: id });
  }
  /** the person looked, and it's there */
  function confirmThere(uid: string, part: string, url: string | null) {
    const r = db.prepare('SELECT * FROM social_deliveries WHERE id=? AND user_id=?').get(part, uid) as Row | undefined;
    if (!r || r.status !== 'unsure') throw new Refuse(404, 'Not found');
    set(r.id, { status: 'posted', error: null, url, note: 'You confirmed this one.' });
    const s = statusOf(parts(r.post_id));
    db.prepare('UPDATE social_posts SET status=?, updated_at=? WHERE id=?').run(s, iso(), r.post_id);
  }
  /** stop whatever hasn't been sent yet */
  function stop(uid: string, id: string): number {
    const r = post(uid, id);
    if (!r || r.status !== 'publishing') throw new Refuse(409, 'This post isn’t being sent.');
    let late = 0;
    for (const p of parts(id)) if (!deliveryFinal(p.status)) {
      const s = JSON.parse(p.state);
      if (s.commit || s.sent) late++;
      else if (running.has(p.id)) stopping.add(p.id); // caught just before the step that makes it real
      else set(p.id, { status: 'failed', error: 'You stopped this before it was sent.', finished_at: now() });
    }
    settlePost(id);
    return late;
  }
  const nudge = (platform: Platform, match?: string) => db.prepare(`UPDATE social_deliveries SET next_at=? WHERE status='waiting' AND platform=? AND (? IS NULL OR instr(state, ?))`).run(now(), platform, match ?? null, match ?? '').changes;
  return { list, save, saveMany, approve, asking, move, shift, remove, duplicate, retry, confirmThere, stop, series, saveSeries, removeSeries, makeSeries, fire, tick, pump, nudge, problems, view, post, content };
}
export type Engine = ReturnType<typeof createEngine>;
