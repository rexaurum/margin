import { formatTable, parseTable } from './inline';
import { uid } from './ops';
import type { Block, BlockType, Note } from './types';

export const isList = (t: BlockType) => t === 'check' || t === 'bullet' || t === 'number';

/** the number shown beside each numbered line; other lines have none */
export function listNumbers(blocks: Pick<Block, 'type' | 'indent'>[]): (number | null)[] {
  const at: number[] = [];
  return blocks.map((b) => {
    const d = b.indent || 0;
    if (!isList(b.type)) { at.length = 0; return null; }
    at.length = d + 1; // deeper lists start again
    if (b.type !== 'number') { at[d] = 0; return null; }
    return (at[d] = (at[d] || 0) + 1);
  });
}

/** Markdown for each block, in order */
export function blockMarkdown(blocks: Block[]): string[] {
  const nums = listNumbers(blocks);
  return blocks.map((b, i) => {
    const pad = isList(b.type) ? '    '.repeat(b.indent || 0) : '';
    switch (b.type) {
      case 'h1': return `## ${b.text}`;
      case 'h2': return `### ${b.text}`;
      case 'h3': return `#### ${b.text}`;
      case 'check': return `${pad}- [${b.checked ? 'x' : ' '}] ${b.text}`;
      case 'bullet': return `${pad}- ${b.text}`;
      case 'number': return `${pad}${nums[i]}. ${b.text}`;
      case 'quote': return `> ${b.text}`;
      case 'code': return `\`\`\`\n${b.text}\n\`\`\``;
      case 'divider': return '---';
      case 'table': return formatTable(parseTable(b.text));
      default: return b.text;
    }
  });
}

export function blocksToMarkdown(n: Pick<Note, 'title' | 'blocks'>): string {
  const lines: string[] = [];
  if (n.title) lines.push(`# ${n.title}`, '');
  blockMarkdown(n.blocks).forEach((md, i) => {
    // a rule right under text would read as a heading, and tables need space
    const apart = (b?: Block) => b?.type === 'divider' || b?.type === 'table';
    const last = lines[lines.length - 1];
    if (i && last && (apart(n.blocks[i]) || apart(n.blocks[i - 1]))) lines.push('');
    lines.push(md);
  });
  return lines.join('\n') + '\n';
}

export function markdownToBlocks(md: string): { title: string; blocks: Block[] } {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  let title = '';
  const blocks: Block[] = [];
  let widths: number[] = []; // how far each open list level is indented
  const list = (type: BlockType, space: string, text: string, extra: Partial<Block> = {}) => {
    const w = space.replace(/\t/g, '    ').length;
    while (widths.length && widths[widths.length - 1] > w) widths.pop();
    if (!widths.length || widths[widths.length - 1] < w) widths.push(w);
    const indent = Math.min(3, widths.length - 1);
    blocks.push({ id: uid('b_'), type, text, ...(indent ? { indent } : {}), ...extra });
  };
  const unspace = () => { const b = blocks[blocks.length - 1]; if (b?.type === 'p' && !b.text) blocks.pop(); }; // the gap Markdown needs before a rule or table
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
      widths = [];
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|(\s*:?-+:?\s*\|)+\s*$/.test(lines[i + 1] || '')) {
      const rows = [l];
      while (i + 1 < lines.length && /^\s*\|/.test(lines[i + 1])) rows.push(lines[++i]);
      unspace();
      blocks.push({ id: uid('b_'), type: 'table', text: formatTable(parseTable(rows.join('\n'))) });
      widths = [];
      continue;
    }
    let m;
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { widths = []; unspace(); blocks.push({ id: uid('b_'), type: 'divider', text: '' }); continue; }
    if ((m = l.match(/^(\s*)[-*+]\s+\[([ xX])\]\s?(.*)$/))) { list('check', m[1], m[3], { checked: m[2] !== ' ' }); continue; }
    if ((m = l.match(/^(\s*)[-*+]\s+(.*)$/))) { list('bullet', m[1], m[2]); continue; }
    if ((m = l.match(/^(\s*)\d{1,3}[.)]\s+(.*)$/))) { list('number', m[1], m[2]); continue; }
    if (l.trim()) widths = [];
    if ((m = l.match(/^(#{1,4})\s+(.*)$/))) blocks.push({ id: uid('b_'), type: (['h1', 'h1', 'h2', 'h3'] as const)[m[1].length - 1], text: m[2] });
    else if ((m = l.match(/^>\s?(.*)$/))) blocks.push({ id: uid('b_'), type: 'quote', text: m[1] });
    else if (l.trim() || (blocks.length && blocks[blocks.length - 1].text && blocks[blocks.length - 1].type !== 'table')) blocks.push({ id: uid('b_'), type: 'p', text: l });
  }
  while (blocks.length > 1 && !blocks[blocks.length - 1].text && blocks[blocks.length - 1].type !== 'divider') blocks.pop();
  if (!blocks.length) blocks.push({ id: uid('b_'), type: 'p', text: '' });
  return { title, blocks };
}
