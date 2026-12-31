// Publishing videos to social pages: the shape of a post, the checks both the
// app and the server run, and what is sent to Post for Me.

export const PLATFORMS = ['youtube', 'facebook', 'instagram', 'tiktok', 'threads'] as const;
export type Platform = (typeof PLATFORMS)[number];
export const PLATFORM_NAMES: Record<Platform, string> = { youtube: 'YouTube', facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', threads: 'Threads' };

export interface PublishAccount { id: string; platform: Platform; username: string; photo: string | null; connected: boolean; brand: string }

/** draft: only saved. sending: waiting for Post for Me to confirm. The last three are final. */
export type PublishStatus = 'draft' | 'sending' | 'scheduled' | 'processing' | 'posted' | 'partial' | 'failed';
export interface PublishResult { accountId: string; ok: boolean; url: string | null; error: string | null }

/** what a person fills in */
export interface PublishContent {
  caption: string;
  /** YouTube only */
  title: string;
  accounts: string[];
  /** a different caption for some pages, by account id */
  captions: Record<string, string>;
  media: { url: string; name: string } | null;
  youtubePrivacy: 'public' | 'unlisted' | 'private';
  madeForKids: boolean;
  /** never chosen for the person: TikTok requires a deliberate choice */
  tiktokPrivacy: 'public' | 'private' | null;
  tiktokComment: boolean;
  tiktokDuet: boolean;
  tiktokStitch: boolean;
  /** realistic altered or AI-made content, labelled on YouTube and TikTok */
  aiMade: boolean;
}
export interface PublishPost extends PublishContent { id: string; status: PublishStatus; scheduledAt: string | null; error: string | null; results: PublishResult[]; createdAt: string; updatedAt: string }

export const emptyPublish = (): PublishContent => ({
  caption: '', title: '', accounts: [], captions: {}, media: null, youtubePrivacy: 'public', madeForKids: false,
  tiktokPrivacy: null, tiktokComment: false, tiktokDuet: false, tiktokStitch: false, aiMade: false,
});

export const CAPTION_LIMITS: Record<Platform, number> = { youtube: 5000, facebook: 5000, instagram: 2200, tiktok: 2200, threads: 500 };
export const TITLE_LIMIT = 100;
/** changes stop this long before a post goes out, so it can't be sent twice */
export const LOCK_MS = 2 * 60_000;
export const MAX_AHEAD_MS = 365 * 86400_000;

export const captionFor = (c: PublishContent, accountId: string) => c.captions[accountId]?.trim() || c.caption.trim();
export const publishFinal = (s: PublishStatus) => s === 'posted' || s === 'partial' || s === 'failed';
export const publishName = (p: PublishContent) => p.title.trim() || p.caption.trim().split('\n')[0].slice(0, 80) || p.media?.name || 'Untitled post';

/** close to its time, or already on its way */
export const publishLocked = (p: Pick<PublishPost, 'status' | 'scheduledAt'>, now = Date.now()) =>
  p.status === 'sending' || p.status === 'processing' || publishFinal(p.status) || (p.status === 'scheduled' && !!p.scheduledAt && Date.parse(p.scheduledAt) - now < LOCK_MS);

/** everything that would stop this going out, in plain words */
export function publishProblems(c: PublishContent, accounts: PublishAccount[]): string[] {
  const out: string[] = [];
  const chosen = c.accounts.map((id) => accounts.find((a) => a.id === id));
  const on = (p: Platform) => chosen.some((a) => a?.platform === p);
  if (!c.media) out.push('Add a video.');
  if (!c.accounts.length) out.push('Choose at least one page.');
  if (chosen.some((a) => !a)) out.push('One of the chosen pages is no longer connected. Choose again.');
  for (const a of chosen) {
    if (!a) continue;
    if (!a.connected) out.push(`Reconnect ${a.username} on ${PLATFORM_NAMES[a.platform]}.`);
    const n = [...captionFor(c, a.id)].length, max = CAPTION_LIMITS[a.platform];
    if (n > max) out.push(`The caption for ${a.username} on ${PLATFORM_NAMES[a.platform]} is ${n - max} characters too long (the limit is ${max}).`);
  }
  if (on('youtube')) {
    if (!c.title.trim()) out.push('Add a YouTube title.');
    if ([...c.title.trim()].length > TITLE_LIMIT) out.push(`The YouTube title is longer than ${TITLE_LIMIT} characters.`);
    if (/[<>]/.test(c.title)) out.push('YouTube titles can’t contain < or >.');
  }
  if (on('tiktok') && !c.tiktokPrivacy) out.push('Choose who can see it on TikTok.');
  return [...new Set(out)];
}

/** when to send it. There is no default on purpose: leaving the time out posts immediately. */
export type PublishWhen = { kind: 'draft' } | { kind: 'now' } | { kind: 'at'; at: string };

export function publishPayload(c: PublishContent, accounts: PublishAccount[], when: PublishWhen, externalId: string, now = Date.now()) {
  let scheduled_at: string | null = null;
  if (when.kind === 'at') {
    const t = Date.parse(when.at);
    if (!Number.isFinite(t)) throw new Error('A scheduled post needs a time');
    scheduled_at = new Date(t).toISOString();
  } else if (when.kind === 'draft') {
    // a draft isn't sent at all, but no time means "immediately" there, so a far
    // date is a second lock in case the draft flag is ever ignored
    scheduled_at = new Date(now + 364 * 86400_000).toISOString();
  } else if (when.kind !== 'now') throw new Error('Say when to post');
  const uses = (p: Platform) => accounts.some((a) => a.platform === p && c.accounts.includes(a.id));
  return {
    caption: c.caption.trim(),
    social_accounts: c.accounts,
    external_id: externalId,
    isDraft: when.kind === 'draft',
    scheduled_at,
    media: c.media ? [{ url: c.media.url }] : [],
    platform_configurations: {
      ...(uses('youtube') ? { youtube: { title: c.title.trim(), privacy_status: c.youtubePrivacy, made_for_kids: c.madeForKids, contains_synthetic_media: c.aiMade, localizations: null } } : {}),
      ...(uses('tiktok') && c.tiktokPrivacy ? { tiktok: { privacy_status: c.tiktokPrivacy, allow_comment: c.tiktokComment, allow_duet: c.tiktokDuet, allow_stitch: c.tiktokStitch, is_ai_generated: c.aiMade } } : {}),
      ...(uses('instagram') ? { instagram: { placement: 'reels', share_to_feed: true } } : {}),
      ...(uses('facebook') ? { facebook: { placement: 'reels' } } : {}),
    },
    account_configurations: c.accounts.filter((id) => c.captions[id]?.trim()).map((id) => ({ social_account_id: id, configuration: { caption: c.captions[id].trim(), localizations: null } })),
  };
}
