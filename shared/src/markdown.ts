import { uid } from './ops';
import type { Block, Note } from './types';

export function blocksToMarkdown(n: Pick<Note, 'title' | 'blocks'>): string {
  const lines: string[] = [];
  if (n.title) lines.push(`# ${n.title}`, '');
  for (const b of n.blocks) {
    switch (b.type) {
      case 'h1': lines.push(`## ${b.text}`); break;
      case 'h2': lines.push(`### ${b.text}`); break;
      case 'h3': lines.push(`#### ${b.text}`); break;
      case 'check': lines.push(`- [${b.checked ? 'x' : ' '}] ${b.text}`); break;
      case 'bullet': lines.push(`- ${b.text}`); break;
      case 'quote': lines.push(`> ${b.text}`); break;
      case 'code': lines.push('```', b.text, '```'); break;
      default: lines.push(b.text);
    }
  }
  return lines.join('\n') + '\n';
}

export function markdownToBlocks(md: string): { title: string; blocks: Block[] } {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  let title = '';
  const blocks: Block[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!title && !blocks.length && /^#\s+/.test(l)) {
      title = l.replace(/^#\s+/, '').trim();
      continue;
    }
    if (l.startsWith('```')) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) body.push(lines[i++]);
      blocks.push({ id: uid('b_'), type: 'code', text: body.join('\n') });
      continue;
    }
    let m;
    if ((m = l.match(/^\s*[-*]\s+\[([ xX])\]\s?(.*)$/))) blocks.push({ id: uid('b_'), type: 'check', text: m[2], checked: m[1] !== ' ' });
    else if ((m = l.match(/^(#{1,4})\s+(.*)$/))) blocks.push({ id: uid('b_'), type: (['h1', 'h1', 'h2', 'h3'] as const)[m[1].length - 1], text: m[2] });
    else if ((m = l.match(/^\s*[-*]\s+(.*)$/))) blocks.push({ id: uid('b_'), type: 'bullet', text: m[1] });
    else if ((m = l.match(/^>\s?(.*)$/))) blocks.push({ id: uid('b_'), type: 'quote', text: m[1] });
    else if (l.trim() || (blocks.length && blocks[blocks.length - 1].text)) blocks.push({ id: uid('b_'), type: 'p', text: l });
  }
  while (blocks.length > 1 && !blocks[blocks.length - 1].text) blocks.pop();
  if (!blocks.length) blocks.push({ id: uid('b_'), type: 'p', text: '' });
  return { title, blocks };
}
