// Social Studio for assistants (Claude, ChatGPT). An address like /mcp/… works as
// a password, so nothing here can publish or schedule: only read, and save drafts.

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { audience, bestTags, bestTimes, contentIdeas, describeSlot, engagement, growth, instantToLocal, isValidDate, localToInstant, PLATFORM, platformName, socialName, todayIn, topItems, addDays, totals, type SocialAccount } from '@margin/shared';
import type { User } from '../auth';
import type { Social } from './index';

const text = (s: string) => ({ content: [{ type: 'text' as const, text: s }] });
const fail = (s: string) => ({ ...text(s), isError: true });
const NOTE = 'Draft only. The user approves and schedules it in Margin.';

export function socialTools(server: McpServer, social: Social, user: User, baseUrl: string) {
  const a = social.assistant, when = (iso: string) => { const l = instantToLocal(Date.parse(iso), user.tz); return `${l.date} ${l.time}`; };
  const line = (x: SocialAccount) => `${x.name} on ${platformName(x.platform)} · id:${x.id} · caption limit ${PLATFORM[x.platform].text}${x.followers != null ? ` · ${x.followers} followers` : ''}${x.status !== 'ok' ? ' · needs connecting again' : ''}${x.paused ? ' · paused' : ''}`;

  server.registerTool('social_overview', {
    title: 'Social Studio overview', description: 'The user’s connected social accounts (with ids), brands, scheduled posts, drafts and recent results. Read this before drafting posts.', inputSchema: {}, annotations: { readOnlyHint: true },
  }, async () => {
    const o = a.overview(user.id), show = (s: string[]) => o.posts.filter((p) => s.includes(p.status)).map((p) => `- ${p.scheduledAt ? when(p.scheduledAt) : 'no time'} · ${p.status} · ${socialName(p)} · ${p.accounts.map((i) => o.accounts.find((x) => x.id === i)?.name).filter(Boolean).join(', ')}`);
    return text([`Time zone: ${user.tz}`, `Accounts:\n${o.accounts.map((x) => `- ${line(x)}`).join('\n') || '- none connected yet'}`, o.brands.length ? `Brands: ${o.brands.map((b) => `${b.name}${b.tags ? ` (usual hashtags: ${b.tags})` : ''}`).join('; ')}` : '', `Scheduled:\n${show(['scheduled', 'publishing']).join('\n') || '- nothing'}`, `Drafts:\n${show(['draft']).join('\n') || '- none'}`, `Recent:\n${show(['posted', 'partial', 'failed', 'missed']).slice(0, 15).join('\n') || '- none'}`].filter(Boolean).join('\n\n'));
  });

  server.registerTool('social_insights', {
    title: 'Social media results', description: 'What the platforms reported for the user’s accounts: totals, follower change, best posts, hashtags and times that did better than usual, and ideas with the evidence behind them. Missing numbers mean the platform doesn’t report them.', inputSchema: { days: z.number().int().min(7).max(120).default(30) }, annotations: { readOnlyHint: true },
  }, async ({ days }) => {
    const d = a.insights(user.id), today = todayIn(user.tz), from = addDays(today, -days), items = d.items.filter((i) => instantToLocal(Date.parse(i.at), user.tz).date >= from), t = totals(items), times = bestTimes(d.items, user.tz);
    if (!d.items.length) return text('No results have been read yet. They appear a few hours after an account is connected.');
    return text([
      `Last ${days} days: ${t.posts} posts, ${t.views ?? 'unknown'} views, ${t.engagement ?? 'unknown'} likes, comments, shares and saves.`,
      `Followers:\n${d.accounts.map((x) => { const g = growth(d.followers, x.id, from, today); return `- ${x.name} on ${platformName(x.platform)}: ${g ? `${g.now}${g.change != null ? ` (${g.change >= 0 ? '+' : ''}${g.change} since ${g.since})` : ''}` : 'unknown'}`; }).join('\n')}`,
      `Best posts:\n${topItems(items, 8).map(({ item, lift }) => `- ${item.text.replace(/\s+/g, ' ').slice(0, 120) || '(no caption)'} · ${platformName(item.platform)} · ${audience(item.metrics) ?? '?'} views, ${engagement(item.metrics) ?? '?'} engagement${lift ? ` · ${lift.toFixed(1)}x usual` : ''}`).join('\n')}`,
      `Good times: ${times.ideas.map((x) => `${describeSlot(x)} (${x.posts} posts)`).join('; ') || `none stands out yet (${times.from} usable posts)`}`,
      `Hashtags: ${bestTags(d.items).map((x) => `${x.tag} (${x.lift.toFixed(1)}x, ${x.posts} posts)`).join(', ') || 'not enough data yet'}`,
      `Ideas:\n${contentIdeas(d.items, d.accounts, today, user.tz).map((x) => `- ${x.text} (${x.why})`).join('\n') || '- none yet'}`,
    ].join('\n\n'));
  });

  server.registerTool('draft_social_post', {
    title: 'Draft a social post', description: `Save a social media draft in Margin: captions, hashtags, a different caption per account, and a suggested time. ${NOTE} Media is added by the user. Use social_overview first for account ids. Write in the user’s own voice and never invent facts.`,
    inputSchema: {
      text: z.string().max(20_000).describe('The caption shared by all accounts, without hashtags'), hashtags: z.string().max(1000).optional(), title: z.string().max(100).optional().describe('YouTube or Pinterest title'), link: z.string().url().optional(),
      account_ids: z.array(z.string()).max(30).default([]), per_account: z.array(z.object({ account_id: z.string(), text: z.string().max(20_000), hashtags: z.string().max(1000).optional() })).max(30).optional().describe('Different wording for some accounts'),
      suggested_date: z.string().optional().describe('YYYY-MM-DD in the user’s time zone'), suggested_time: z.string().regex(/^\d\d:\d\d$/).optional(),
    },
  }, async (x) => {
    const mine = new Set(a.overview(user.id).accounts.map((i) => i.id)), bad = [...x.account_ids, ...(x.per_account || []).map((p) => p.account_id)].filter((i) => !mine.has(i));
    if (bad.length) return fail(`No account with id ${bad.join(', ')}. Call social_overview for the list.`);
    if (x.suggested_date && !isValidDate(x.suggested_date)) return fail('suggested_date must be YYYY-MM-DD');
    const at = x.suggested_date ? new Date(localToInstant(x.suggested_date, x.suggested_time || '18:00', user.tz)).toISOString() : null;
    if (at && Date.parse(at) < Date.now()) return fail('That time has passed. Suggest a later one.');
    const p = a.draft(user.id, { text: x.text, tags: x.hashtags || '', title: x.title || '', link: x.link || '', accounts: [...new Set([...x.account_ids, ...(x.per_account || []).map((i) => i.account_id)])], per: Object.fromEntries((x.per_account || []).map((i) => [i.account_id, { text: i.text, ...(i.hashtags !== undefined ? { tags: i.hashtags } : {}) }])) }, at, user.tz);
    const todo = a.problems(user.id, p).map((i) => i.text);
    return text(`Saved a draft${at ? ` for ${when(at)}` : ''}: ${socialName(p)}\n${baseUrl}/studio/${p.id}\nThe user approves it in Margin → Social Studio.${todo.length ? `\nStill to sort out: ${todo.join(' ')}` : ''}`);
  });
}
