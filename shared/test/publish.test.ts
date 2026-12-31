import { describe, expect, it } from 'vitest';
import { captionFor, emptyPublish, publishLocked, publishPayload, publishProblems, type Platform, type PublishAccount, type PublishContent } from '../src/index';

const acc = (id: string, platform: Platform, connected = true): PublishAccount => ({ id, platform, username: `@${id}`, photo: null, connected, brand: '' });
const accounts = [acc('yt', 'youtube'), acc('fb', 'facebook'), acc('ig', 'instagram'), acc('tt', 'tiktok'), acc('th', 'threads'), acc('yt2', 'youtube')];
const post = (f: Partial<PublishContent> = {}): PublishContent => ({ ...emptyPublish(), caption: 'Hello', title: 'Title', accounts: ['yt', 'fb', 'ig', 'tt', 'th'], tiktokPrivacy: 'public', media: { url: 'https://m.test/v.mp4', name: 'v.mp4' }, ...f });

describe('checking a post', () => {
  it('passes a complete post and names everything that is missing', () => {
    expect(publishProblems(post(), accounts)).toEqual([]);
    expect(publishProblems(emptyPublish(), accounts)).toEqual(['Add a video.', 'Choose at least one page.']);
    expect(publishProblems(post({ title: ' ', tiktokPrivacy: null }), accounts)).toEqual(['Add a YouTube title.', 'Choose who can see it on TikTok.']);
    expect(publishProblems(post({ accounts: ['fb'], title: '', tiktokPrivacy: null }), accounts)).toEqual([]); // only asked when needed
  });
  it('checks each page’s own caption against its platform', () => {
    const long = 'x'.repeat(600);
    expect(publishProblems(post({ caption: long }), accounts)).toEqual(['The caption for @th on Threads is 100 characters too long (the limit is 500).']);
    expect(publishProblems(post({ caption: long, captions: { th: 'short' } }), accounts)).toEqual([]);
  });
  it('catches pages that are signed out or gone', () => {
    expect(publishProblems(post({ accounts: ['fb', 'zz'] }), [acc('fb', 'facebook', false)])).toEqual(['One of the chosen pages is no longer connected. Choose again.', 'Reconnect @fb on Facebook.']);
  });
});

describe('what is sent', () => {
  it('always says when: a time, now, or a draft parked far away', () => {
    const now = Date.parse('2027-01-01T00:00:00Z');
    const at = publishPayload(post(), accounts, { kind: 'at', at: '2027-01-04T18:00:00+11:00' }, 'x', now);
    expect([at.scheduled_at, at.isDraft]).toEqual(['2027-01-04T07:00:00.000Z', false]);
    const draft = publishPayload(post(), accounts, { kind: 'draft' }, 'x', now);
    expect(draft.isDraft).toBe(true);
    expect(Date.parse(draft.scheduled_at!)).toBeGreaterThan(now + 300 * 86400_000);
    expect(publishPayload(post(), accounts, { kind: 'now' }, 'x', now)).toMatchObject({ scheduled_at: null, isDraft: false });
    for (const bad of [{ kind: 'at', at: '' }, { kind: 'at' }, {}, { kind: 'later' }]) expect(() => publishPayload(post(), accounts, bad as any, 'x')).toThrow();
  });
  it('sets each platform up, and only the ones in use', () => {
    const p = publishPayload(post({ captions: { ig: 'For IG', fb: ' ' }, aiMade: true }), accounts, { kind: 'now' }, 'x');
    expect(p.platform_configurations).toMatchObject({ youtube: { title: 'Title', privacy_status: 'public', contains_synthetic_media: true }, tiktok: { privacy_status: 'public', allow_comment: false, is_ai_generated: true }, instagram: { placement: 'reels' }, facebook: { placement: 'reels' } });
    expect(p.account_configurations).toEqual([{ social_account_id: 'ig', configuration: { caption: 'For IG', localizations: null } }]);
    expect(Object.keys(publishPayload(post({ accounts: ['th'] }), accounts, { kind: 'now' }, 'x').platform_configurations)).toEqual([]);
    expect(captionFor(post({ captions: { fb: '  ' } }), 'fb')).toBe('Hello');
  });
  it('locks a post shortly before its time and once it is on its way', () => {
    const now = Date.parse('2027-01-01T00:00:00Z'), at = (m: number) => new Date(now + m * 60_000).toISOString();
    expect(publishLocked({ status: 'scheduled', scheduledAt: at(3) }, now)).toBe(false);
    expect(publishLocked({ status: 'scheduled', scheduledAt: at(1) }, now)).toBe(true);
    expect(['draft', 'sending', 'processing', 'posted'].map((s) => publishLocked({ status: s as any, scheduledAt: null }, now))).toEqual([false, true, true, true]);
  });
});
