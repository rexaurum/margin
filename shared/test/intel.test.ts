import { describe, expect, it } from 'vitest';
import { parseSeen, splitSound, sameSubject, addDays, briefGaps, buildBrief, calibration, checkTitle, creatorStats, findGaps, forecast, isQuestion, learn, LENGTHS, linesFor, mentions, movement, newChannel, outliers, parseImport, patternOf, readNumber, relevance, repurpose, reviewClip, reviewText, scoreTopic, tierOf, topicKey, trendStage, APPROACHES, type CreatorPost, type Reading, type SocialItem, type Topic } from '../src';

const H = 3600_000, D = 24 * H, NOW = Date.parse('2027-01-02T00:00:00Z');
const topic = (f: Partial<Topic> = {}, values: number[] = [], every = H): Topic => ({ id: 't1', key: 'price rice', title: 'rice price', region: 'PH', firstAt: NOW - 10 * H, lastAt: NOW, returned: false, seen: [{ source: 'google', value: values[values.length - 1] ?? 2000, url: null, at: NOW }], refs: [], readings: values.map((value, i): Reading => ({ value, source: 'google', at: NOW - (values.length - 1 - i) * every })), category: null, langs: null, checkedAt: NOW, ...f });
const around = { now: NOW, headlines: 2, elsewhere: [], rivals: null, rivalBest: null };
const ch = newChannel('c1', '2027-01-01', { name: 'StatsPh', keywords: ['rice', 'population', 'inflation'], pillars: ['Prices'], avoid: ['gambling'], languages: ['tl'], country: 'PH' });
const post = (i: number, views: number | null, f: Partial<CreatorPost> = {}): CreatorPost => ({ creatorId: 'a', platform: 'tiktok', remoteId: `p${i}`, url: null, title: `Post ${i}`, at: NOW - (i + 3) * D, format: 'short', seconds: 30, thumb: null, metrics: { views, likes: 10 }, points: [], checkedAt: NOW, ...f });

describe('words', () => {
  it('sees the same subject through spelling, accents and word order', () => { expect(topicKey('The Price of Rice')).toBe(topicKey('rice price')); expect(topicKey('Niño')).toBe('nino'); });
  it('matches whole words, not pieces of them', () => { expect(mentions('Rice prices rise again', 'rice price')).toBe(true); expect(mentions('The price of freedom', 'rice')).toBe(false); expect(mentions('anything', '')).toBe(false); });
  it('knows a question in four languages', () => { for (const q of ['how to vote', 'Magkano ang bigas', 'paano magluto', 'unsa ang Sinulog', 'Is it safe?']) expect(isQuestion(q)).toBe(true); expect(isQuestion('Manila Bay')).toBe(false); });
});

describe('stages', () => {
  it.each([
    ['new', topic({ firstAt: NOW - H }, [100])], ['breakout', topic({ firstAt: NOW - 20 * H, seen: [{ source: 'google', value: 50_000, url: null, at: NOW }] }, [1000, 5000, 20_000, 50_000], 4 * H)], ['emerging', topic({}, [100, 120, 140], 5 * H)],
    ['declining', topic({ lastAt: NOW - 9 * H }, [500])], ['peaking', topic({ firstAt: NOW - 30 * H }, [5000, 5000, 5000], 6 * H)], ['resurfacing', topic({ returned: true }, [200, 300], 3 * H)],
  ] as const)('%s', (stage, t) => { expect(trendStage(t, around)).toBe(stage); });
  it('calls an old, covered, flat one saturated, and a falling one declining', () => { expect(trendStage(topic({ firstAt: NOW - 5 * D }, [900, 900, 900], 6 * H), { now: NOW, headlines: 8 })).toBe('saturated'); expect(trendStage(topic({ firstAt: NOW - 5 * D }, [9000, 4000, 2000], 6 * H), around)).toBe('declining'); });
  it('doesn’t call something gone when nobody has looked since', () => { expect(trendStage(topic({ lastAt: NOW - 30 * H, checkedAt: NOW - 30 * H }, [500, 500], 2 * H), around)).not.toBe('declining'); });
  it('needs time between readings before it claims growth', () => { expect(movement(topic({}, [100, 900], 5 * 60_000))!.perDay).toBeNull(); });
});

describe('scores', () => {
  it('always shows its working, and the parts add up', () => {
    const s = scoreTopic(topic({}, [500, 1000, 2000, 5000], 3 * H), around, ch);
    for (const x of [s.viral, s.opportunity, s.competition, s.saturation]) { const of = x.parts.reduce((n, p) => n + p.of, 0), got = x.parts.reduce((n, p) => n + p.points, 0); expect(x.value).toBeGreaterThanOrEqual(0); expect(x.value).toBeLessThanOrEqual(100); expect(Math.abs(x.value! - (got / of) * 100)).toBeLessThan(1); expect(x.parts.every((p) => p.why && p.points <= p.of + 0.05)).toBe(true); }
  });
  it('lists what it doesn’t know instead of counting it as zero', () => {
    const none = scoreTopic(topic({ readings: [], seen: [{ source: 'google', value: null, url: null, at: NOW }] }), { ...around, headlines: null }, null);
    expect(none.viral.missing.join()).toMatch(/Growth/); expect(none.viral.missing.join()).toMatch(/Shares, saves, retention/); expect(none.competition.value).toBeNull(); expect(none.relevance).toBeNull(); expect(none.confidence.level).toBe('low');
  });
  it('rewards growth, and is surer with more evidence', () => { const a = scoreTopic(topic({}, [1000, 1000, 1000, 1000], 3 * H), around, ch), b = scoreTopic(topic({}, [200, 400, 700, 1000], 3 * H), around, ch); expect(b.viral.value!).toBeGreaterThan(a.viral.value!); expect(b.confidence.level).not.toBe('low'); });
  it('keeps off-topic and forbidden subjects away', () => { const off = relevance({ title: 'wizards vs spurs', region: 'PH', refs: [] }, ch), bad = relevance({ title: 'rice gambling', region: 'PH', refs: [] }, ch); expect(off.value).toBeLessThanOrEqual(20); expect(bad.value).toBe(0); expect(bad.blocked).toBe('gambling'); expect(relevance({ title: 'rice prices', region: 'PH', refs: [] }, ch).value).toBeGreaterThan(80); });
});

describe('outliers', () => {
  it('a 500,000-view post against a usual 5,000 is 100×', () => { const o = outliers([...Array.from({ length: 8 }, (_, i) => post(i, 5000)), post(9, 500_000)], NOW); expect(o[0].multiple).toBe(100); expect(tierOf(o[0].multiple)).toBe(100); expect(o[0].usual).toBe(5000); expect(tierOf(1.9)).toBeNull(); });
  it('says nothing with too few posts to compare', () => { expect(outliers([post(1, 10), post(2, 1000)], NOW)).toEqual([]); });
  it('compares shorts with shorts when there are enough', () => { const l = [...Array.from({ length: 6 }, (_, i) => post(i, 1000)), ...Array.from({ length: 6 }, (_, i) => post(i + 10, 50_000, { format: 'video' })), post(30, 10_000)]; expect(outliers(l, NOW).find((o) => o.post.remoteId === 'p30')!.multiple).toBe(10); });
  it('uses reactions where nobody publishes views, and says so', () => { const l = Array.from({ length: 7 }, (_, i) => post(i, null, { metrics: { views: null, likes: i ? 10 : 100 } })); const o = outliers(l, NOW)[0]; expect([o.by, o.multiple]).toEqual(['reactions', 10]); });
  it('marks a post that’s still collecting views', () => { expect(outliers([...Array.from({ length: 6 }, (_, i) => post(i, 1000)), post(50, 5000, { at: NOW - 5 * H })], NOW)[0].early).toBe(true); });
  it('describes a creator', () => { const s = creatorStats([post(0, 100, { title: 'Ep 1: Why rice?' }), post(1, 300, { title: 'Rice ranked' }), post(2, 200, { title: 'Rice in 1990' })], 'Asia/Manila'); expect([s.median, s.average, s.best!.remoteId, s.worst!.remoteId]).toEqual([200, 200, 'p1', 'p0']); expect(s.topics[0].word).toBe('rice'); });
});

describe('forecasts', () => {
  const days = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => ({ date: addDays('2026-12-31', i - n + 1), value: Math.round(f(i)) }));
  it('needs six weeks', () => { expect(forecast(days(41, () => 100))).toBeNull(); });
  it('sees steady interest as evergreen, with a range round it', () => { const f = forecast(days(400, (i) => 1000 + 60 * Math.sin(i * 1.7)))!; expect([f.direction, f.evergreen]).toEqual(['flat', true]); expect(f.points).toHaveLength(14); for (const p of f.points) { expect(p.low).toBeLessThanOrEqual(p.value); expect(p.high).toBeGreaterThanOrEqual(p.value); } });
  it('follows a lasting rise and a lasting fall', () => { expect(forecast(days(90, (i) => 100 * 1.05 ** i))!.direction).toBe('up'); expect(forecast(days(90, (i) => 100_000 * 0.94 ** i))!.direction).toBe('down'); });
  it('falls back to “no change” when its trend doesn’t beat that on the past', () => { let x = 7; const f = forecast(days(120, () => 500 + ((x = (x * 9301 + 49297) % 233280) / 233280) * 400))!; expect(f.error).toBeLessThanOrEqual(f.naive + 1e-9); });
  it('finds a yearly season', () => { const f = forecast(days(400, (i) => { const left = 399 - i; return left >= 344 && left <= 352 ? 5000 : 300; }))!; expect(f.season!.lift).toBeGreaterThan(3); expect(f.season!.date >= '2027-01-08' && f.season!.date <= '2027-01-28').toBe(true); });
});

describe('ideas', () => {
  it('starts a brief without inventing a script or a fact', () => { const b = buildBrief('rice price', ch, { refs: [{ title: 'News', url: 'https://a.b' }] }); expect(b.script).toBe(''); expect(briefGaps(b)).toEqual(['script', 'caption']); expect(b.hooks).toHaveLength(5); expect(b.titles).toHaveLength(6); expect(b.check.length).toBeGreaterThan(1); expect(b.scenes[0].voice).toBe(b.hooks[0]); });
  it('fits every length, and ends on time', () => { for (const s of LENGTHS) { const b = buildBrief('rice', { ...ch, seconds: s }); expect(b.scenes.length).toBeGreaterThan(2); expect(b.scenes[b.scenes.length - 1].time).toMatch(s < 120 ? new RegExp(`${s}s$`) : /:00$/); } });
  it('has a line for every approach in four languages, and none repeats', () => { for (const l of ['en', 'tl', 'taglish', 'ceb']) { const x = linesFor('bigas', l); expect(x).toHaveLength(APPROACHES.length); expect(new Set(x.map((y) => y.hook)).size).toBe(APPROACHES.length); expect(x.every((y) => /bigas/i.test(y.hook) && /bigas/i.test(y.title) && !y.hook.includes('{'))).toBe(true); } });
  it('turns one idea into many', () => { const i = { id: 'i', channelId: 'c1', title: 'Bakit?', subject: 'rice', brief: buildBrief('rice', ch) } as never; expect(repurpose(i, ch, 'shorts')).toHaveLength(5); expect(repurpose(i, ch, 'texts').every((x) => x.brief.format === 'text' && !x.brief.scenes.length)).toBe(true); expect(new Set(repurpose(i, ch, 'shorts').map((x) => x.title)).size).toBe(5); });
  it('spots local gaps', () => { const t = topic({ langs: ['en', 'es'], title: 'rice inflation' }, [2000, 3000], 3 * H), list = [{ topic: t, scores: scoreTopic(t, around, ch) }]; expect(findGaps(ch, list, [], NOW)[0].kind).toBe('language'); const us = topic({ region: 'AU', langs: ['tl'] }, [2000, 3000], 3 * H); expect(findGaps(ch, [{ topic: us, scores: scoreTopic(us, around, ch) }], [], NOW)[0].kind).toBe('abroad'); });
});

describe('titles, scripts and clips', () => {
  it('names shapes', () => { expect(['Why is rice dear?', '5 islands', 'Totoo ba ito?', 'Manila: noon at ngayon', 'Rice vs corn', 'How to cook rice', 'My first trip', 'Rice'].map(patternOf)).toEqual(['question', 'number', 'myth', 'thennow', 'versus', 'howto', 'story', 'plain']); });
  it('warns about claims a video can’t back up', () => { const r = checkTitle('You won’t believe THIS SHOCKING SECRET!!'); expect(r.score).toBeLessThan(70); expect(r.notes.some((n) => /promises more/.test(n.text))).toBe(true); });
  it('reads a script and its comments', () => { const r = reviewText({ script: 'Bakit mahal ang bigas? Pero may sagot. I-follow mo kami.', seconds: 10, comments: 'Galing nito\nMali ang presyo mo\nMagkano sa Cebu?' }); expect(r.notes.find((n) => n.area === 'Opening hook')!.level).toBe('good'); expect(r.notes.find((n) => n.area === 'Call to action')!.level).toBe('good'); expect(r.questions).toEqual(['Magkano sa Cebu?']); expect(r.complaints).toEqual(['Mali ang presyo mo']); expect(r.mood).toEqual({ good: 1, bad: 1, neutral: 1 }); });
  it('turns measurements into advice', () => { const n = reviewClip({ seconds: 30, width: 1080, height: 1920, cuts: [15], openingMotion: 0.01, brightness: 0.1, loop: 0.3, loudness: -30, silences: [{ at: 4, for: 2 }] }); expect(n.filter((x) => x.level === 'watch').map((x) => x.area)).toEqual(['First three seconds', 'Longest shot', 'Gaps in the sound', 'Loudness', 'Brightness']); });
});

describe('importing', () => {
  it('reads trends copied from an app, one a line', () => {
    expect(parseSeen('1. #Sinulog2027 | 1.2M views\nRice price cap\t https://a.test/x\n\nrice price cap\n2027 budget')).toEqual([{ title: '#Sinulog2027', views: 1_200_000, url: null }, { title: 'Rice price cap', views: null, url: 'https://a.test/x' }, { title: '2027 budget', views: null, url: null }]);
    expect(splitSound('Dahan by December Avenue')).toEqual({ title: 'Dahan', artist: 'December Avenue' }); expect(splitSound('Solo')).toEqual({ title: 'Solo', artist: '' });
  });
  it('uses a creator’s usual views when the source gives them, and prefers its own working when it can', () => {
    const now = 1e12, p = (id: string, views: number, usual: number | null = null): any => ({ creatorId: 'a', platform: 'tiktok', remoteId: id, url: null, title: id, at: now - 5 * 86400_000, format: 'short', seconds: 9, thumb: null, metrics: { views }, points: [], checkedAt: now, usual });
    expect(outliers([p('x', 1000, 100)], now)[0]).toMatchObject({ multiple: 10, usual: 100, from: 0 }); expect(outliers([p('x', 1000)], now)).toEqual([]);
    expect(outliers([p('x', 1000, 1), ...[1, 2, 3, 4, 5].map((i) => p(`o${i}`, 200))], now)[0]).toMatchObject({ multiple: 5, from: 5 });
  });
  it('reads a spreadsheet export, counting what it can’t use', () => { const r = parseImport('\uFEFFChannel,Platform,Video title,Video URL,Published,Views,Likes,Subscribers,Duration\n"Ana, PH",YouTube,"Rice, ""explained""",https://youtu.be/abc,2026-12-01,"12,500",1.2K,5K,1:05\nBen,tiktok,No date,,never,5,5,,\n'); expect(r.skipped).toBe(1); expect(r.posts).toEqual([{ creator: 'Ana, PH', platform: 'youtube', title: 'Rice, "explained"', url: 'https://youtu.be/abc', at: Date.parse('2026-12-01'), views: 12500, likes: 1200, comments: null, shares: null, followers: 5000, seconds: 65 }]); });
  it('reads JSON and tabs', () => { expect(parseImport('{"rows":[{"creator":"A","title":"x","date":1764547200,"views":3,"url":"https://www.tiktok.com/@a/1"}]}').posts[0]).toMatchObject({ platform: 'tiktok', views: 3, at: 1764547200000 }); expect(parseImport('creator\ttitle\tdate\tviews\nA\tHello, all\t2026-01-01\t9').posts[0].title).toBe('Hello, all'); });
  it('doesn’t guess at numbers', () => { expect([readNumber('3M+'), readNumber('1.5k'), readNumber('lots'), readNumber(''), readNumber(-4)]).toEqual([3_000_000, 1500, null, null, null]); });
});

describe('learning', () => {
  const item = (i: number, text: string, views: number): SocialItem => ({ accountId: 'a', platform: 'tiktok', remoteId: `${i}`, url: null, text, at: new Date(NOW - i * D).toISOString(), postId: null, metrics: { views }, checkedAt: '' });
  it('finds which openings do better, and waits for three of each', () => { const l = learn([...[1, 2, 3, 4].map((i) => item(i, 'Bakit ganito?', 3000)), ...[5, 6, 7, 8, 9].map((i) => item(i, 'Rice', 1000)), item(10, '5 islands', 9000)]); expect(l.patterns[0].pattern).toBe('question'); expect(l.patterns.some((p) => p.pattern === 'number')).toBe(false); expect(l.approaches).toContain('curiosity'); });
  it('checks itself against results', () => { const i = (o: number, lift: number) => ({ score: { opportunity: o }, result: { lift } }) as never; expect(calibration([i(90, 3), i(50, 1), i(20, 2)])).toEqual({ pairs: 3, right: 2, ideas: 3 }); });
});

describe('lessons from real feeds', () => {
  it('one subject, not two', () => { expect(sameSubject(topicKey('oil price'), topicKey('oil prices'))).toBe(true); expect(sameSubject(topicKey('One year on from deadly Swiss ski resort fire'), topicKey('“A flood of emotions”: one year after the Swiss ski resort fire'))).toBe(true); expect(sameSubject(topicKey('Sinulog'), topicKey('sinulog 2027'))).toBe(true); expect(sameSubject(topicKey('rice price'), topicKey('oil price'))).toBe(false); expect(sameSubject(topicKey('rice'), topicKey('rice price'))).toBe(false); });
  it('popular but off-topic never looks like an opening', () => { expect(scoreTopic(topic({ title: 'Avengers: Doomsday' }, [5000, 90_000, 200_000], 3 * H), around, ch).opportunity.value).toBeLessThanOrEqual(25); });
  it('doesn’t squeeze a headline into a sentence', () => { const b = buildBrief('Higher gas prices seen next week; rollback for diesel', ch); expect(b.titles).toEqual(['Higher gas prices seen next week; rollback for diesel']); expect(b.hooks.join()).not.toMatch(/rollback/); });
  it('no quiz, joke or reaction face about a death', () => { const b = buildBrief('ferry crash', { ...ch, characters: 'Tala' }, { refs: [{ title: 'Two killed in ferry crash', url: 'https://a.b' }] }); expect(b.hooks.join()).not.toMatch(/Tatlong tanong|nagkukunwari/); expect(b.thumbnails.join()).not.toMatch(/reacting/); expect(b.check[0]).toMatch(/hurt/); });
});
