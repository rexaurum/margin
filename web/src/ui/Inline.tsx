import { useMemo, type ReactNode } from 'react';
import { parseInline, type Seg } from '@margin/shared';

/** a line with its formatting shown; links work unless `plain` */
export function Inline({ text, plain, isNote, onNote }: { text: string; plain?: boolean; isNote: (title: string) => boolean; onNote: (title: string) => void }) {
  const segs = useMemo(() => parseInline(text), [text]);
  const one = (s: Seg, i: number) => {
    let el: ReactNode = <span data-s={s.start}>{s.text}</span>;
    if (s.code) el = <code>{el}</code>;
    for (const m of s.marks) el = m === 'b' ? <strong>{el}</strong> : m === 'i' ? <em>{el}</em> : <s>{el}</s>;
    if (plain) return <span key={i}>{el}</span>;
    if (s.href) return <a key={i} href={s.href} target="_blank" rel="noopener noreferrer">{el}</a>;
    if (s.note) {
      const known = isNote(s.note);
      return <a key={i} href="#" className={`note-link${known ? '' : ' missing'}`} title={known ? undefined : 'No note with this name yet. Open to create it.'} onClick={(e) => { e.preventDefault(); onNote(s.note!); }}>{el}</a>;
    }
    return <span key={i}>{el}</span>;
  };
  return <>{segs.map(one)}</>;
}

/** where in the source text a tap on formatted text landed */
export function caretFromPoint(x: number, y: number): number | null {
  const d = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  const p = d.caretPositionFromPoint?.(x, y);
  const r = p ? { node: p.offsetNode, offset: p.offset } : (() => { const c = d.caretRangeFromPoint?.(x, y); return c ? { node: c.startContainer, offset: c.startOffset } : null; })();
  const el = r?.node.parentElement?.closest<HTMLElement>('[data-s]');
  return el && r ? Number(el.dataset.s) + r.offset : null;
}
