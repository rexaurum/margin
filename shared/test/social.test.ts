import { describe, expect, it } from 'vitest';
import { bestTags, bestTimes, blocking, captionFor, contentIdeas, emptySocial, engagementRate, formatFor, growth, isShort, itemsCsv, parseTags, seriesText, socialProblems, statusOf, textLength, topItems, totals, xLength, type Platform, type SocialAccount, type SocialContent, type SocialItem, type SocialMedia } from '../src';

const acc = (platform: Platform, f: Partial<SocialAccount> = {}): SocialAccount => ({ id: platform, platform, name: 'Noynoy', handle: 'n', photo: null, brandId: null, status: 'ok', error: null, paused: false, expiresAt: null, scopes: [], canStats: true, followers: null, extra: {}, ...f });
const file = (kind: 'image' | 'video', f: Partial<SocialMedia> = {}): SocialMedia => ({ id: kind, name: kind, kind, mime: '', size: 1e6, width: 1080, height: 1920, duration: kind === 'video' ? 30 : null, alt: '', ready: true, keep: false, createdAt: '', ...f });
const post = (f: Partial<SocialContent>): SocialContent => ({ ...emptySocial(), text: 'Hello', ...f });
const says = (c: SocialContent, a: SocialAccount[], m: SocialMedia[] = []) => blocking(socialProblems(c, a, m)).map((p) => p.text).join(' ');

describe('captions', () => {
  it('counts the way each platform does', () => {
    expect(xLength('see https://example.com/a/very/long/address/indeed')).toBe(27); expect(xLength('👨‍👩‍👧 ok')).toBe(5); expect(xLength('日本')).toBe(4);
    expect(textLength('bluesky', '👨‍👩‍👧')).toBe(1); expect(textLength('x', 'Año'.normalize('NFC'))).toBe(3);
  });
  it('joins words, link and hashtags, without repeating or misplacing any', () => {
    const c = post({ text: 'Trapik #EDSA', tags: 'edsa pinoy, #Pinoy', link: 'https://a.test' });
    expect(captionFor(c, acc('x'))).toBe('Trapik #EDSA\n\nhttps://a.test\n\n#pinoy'); expect(captionFor(c, acc('instagram'))).toBe('Trapik #EDSA\n\n#pinoy'); expect(captionFor(c, acc('linkedin'))).not.toContain('https'); expect(captionFor({ ...c, media: ['image'] }, acc('linkedin'))).toContain('https');
    expect(captionFor({ ...c, per: { x: { text: 'Short', tags: '' } } }, acc('x'))).toBe('Short\n\nhttps://a.test'); expect(parseTags('#Panguil_Bay niño!')).toEqual(['#Panguil_Bay', '#niño']);
  });
});
describe('checks', () => {
  it('needs what each platform needs', () => {
    expect(says(post({ accounts: ['instagram'] }), [acc('instagram')])).toMatch(/needs a picture or a video/); expect(says(post({ accounts: ['youtube'], media: ['image'] }), [acc('youtube')], [file('image')])).toMatch(/videos here.*title.*made for kids/s);
    expect(says(post({ accounts: ['x'], text: 'x'.repeat(281) }), [acc('x')])).toMatch(/1 too long/); expect(says(post({ accounts: ['pinterest'], media: ['image'] }), [acc('pinterest')], [file('image')])).toMatch(/board/);
    expect(says(post({ accounts: ['tiktok'], media: ['video'], tiktok: { ...emptySocial().tiktok, mode: 'direct' } }), [acc('tiktok')], [file('video')])).toMatch(/who can see it on TikTok/);
    expect(says(post({ accounts: ['gone'] }), [])).toMatch(/no longer connected/); expect(says(post({ accounts: ['x'] }), [acc('x', { status: 'reconnect' })])).toMatch(/again/); expect(says(post({}), [])).toMatch(/at least one/);
  });
  it('catches shapes, lengths and mixtures that would be refused', () => {
    expect(says(post({ accounts: ['instagram'], media: ['image'] }), [acc('instagram')], [file('image')])).toMatch(/too tall/); expect(says(post({ accounts: ['x'], media: ['video'] }), [acc('x')], [file('video', { duration: 200 })])).toMatch(/longer than X/);
    expect(says(post({ accounts: ['facebook'], media: ['image', 'video'] }), [acc('facebook')], [file('image'), file('video')])).toMatch(/can’t mix/); expect(says(post({ accounts: ['instagram'], media: ['video'], per: { instagram: { format: 'story' } } }), [acc('instagram')], [file('video', { duration: 90 })])).toMatch(/60 seconds/);
  });
  it('lets a good post through and only mentions soft points', () => { const all = socialProblems(post({ accounts: ['instagram', 'bluesky'], media: ['video'], link: 'https://a.test' }), [acc('instagram'), acc('bluesky')], [file('video')]); expect(blocking(all)).toEqual([]); expect(all[0].soft).toBe(true); });
  it('knows a Reel and a Short when it sees one', () => { expect(formatFor(post({}), acc('facebook'), [file('video')])).toBe('reel'); expect(formatFor(post({}), acc('facebook'), [file('video', { duration: 200 })])).toBe('post'); expect(isShort(file('video', { duration: 181 }))).toBe(false); expect(isShort(file('video', { width: 1920, height: 1080 }))).toBe(false); });
});
describe('where a post stands', () => {
  it('follows its accounts', () => { const s = (...x: any[]) => statusOf(x.map((status) => ({ status }))); expect([s('posted', 'posted'), s('posted', 'failed'), s('failed'), s('posted', 'waiting'), s('unsure'), s()]).toEqual(['posted', 'partial', 'failed', 'publishing', 'partial', 'failed']); });
  it('takes captions in turn', () => { const s = { content: post({}), variants: ['a', ' ', 'b'] }; expect([0, 1, 2].map((n) => seriesText(s, n).text)).toEqual(['a', 'b', 'a']); });
});
describe('insights', () => {
  const item = (i: number, f: Partial<SocialItem> = {}): SocialItem => ({ accountId: 'x', platform: 'x', remoteId: String(i), url: null, text: `Post ${i}`, at: new Date(Date.parse('2027-01-04T01:00:00Z') + i * 86400_000).toISOString(), postId: null, metrics: { views: 100 }, checkedAt: '', ...f });
  it('keeps "not reported" apart from zero', () => { const t = totals([item(1, { metrics: { likes: 0 } })]); expect(t.likes).toBe(0); expect(t.views).toBeNull(); expect(engagementRate({ likes: 3 })).toBeNull(); expect(engagementRate({ likes: 3, views: 0 })).toBeNull(); });
  it('stays quiet until there’s enough, then finds the better slot in the person’s time zone', () => {
    expect(bestTimes(Array.from({ length: 9 }, (_, i) => item(i)), 'UTC').ideas).toEqual([]);
    const mondays = Array.from({ length: 28 }, (_, i) => item(i, { metrics: { views: i % 7 === 0 ? 400 : 100 } })), r = bestTimes(mondays, 'Australia/Sydney'); expect(r.from).toBe(28); expect(r.ideas[0]).toMatchObject({ dow: 1, hour: 12, posts: 4 });
  });
  it('compares each account with itself, so a big one doesn’t drown a small one', () => { const big = Array.from({ length: 4 }, (_, i) => item(i, { accountId: 'big', metrics: { views: 10_000 } })), small = Array.from({ length: 4 }, (_, i) => item(i + 10, { accountId: 'small', text: `t #win`, metrics: { views: i < 2 ? 50 : 10 } })); expect(bestTags([...big, ...small])[0].tag).toBe('#win'); expect(topItems(small, 1)[0].lift).toBeGreaterThan(1.5); });
  it('says what to do next only with a reason', () => { const l = [item(0, { metrics: { views: 900 } }), item(1), item(2), item(3)]; const i = contentIdeas(l, [acc('x'), acc('bluesky')], '2027-01-08', 'UTC'); expect(i[0]).toMatchObject({ text: 'Bring “Post 0” to Noynoy on Bluesky' }); expect(i.every((x) => x.why)).toBe(true); });
  it('needs two counts before calling it growth', () => { expect(growth([{ accountId: 'x', date: '2027-01-02', followers: 5 }], 'x', '2027-01-01', '2027-01-05')!.change).toBeNull(); expect(growth([{ accountId: 'x', date: '2026-12-30', followers: 5 }, { accountId: 'x', date: '2027-01-02', followers: 9 }], 'x', '2027-01-01', '2027-01-05')!.change).toBe(4); });
  it('writes a safe spreadsheet', () => { expect(itemsCsv([item(1, { text: '=1+1' })], [acc('x')], 'UTC').split('\r\n')[1]).toContain(`'=1+1`); });
});
