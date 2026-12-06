import { conflictId } from './ops';
import type { Block } from './types';

const same = (a?: Block, b?: Block) =>
  !!a && !!b && a.type === b.type && a.text === b.text && (a.indent || 0) === (b.indent || 0) && !!a.checked === !!b.checked && (a.taskId || null) === (b.taskId || null);

/**
 * Three-way, block-level merge of a note.
 *  base   = the version both sides started from (may be unknown)
 *  ours   = the version currently stored (another device got there first)
 *  theirs = the incoming edit
 * Blocks edited on only one side take that side. Blocks edited differently on
 * both sides keep both versions; the second is marked `conflictOf` so the UI can
 * ask the user to resolve it. Nothing typed on either device is dropped.
 */
export function mergeBlocks(base: Block[] | null | undefined, ours: Block[], theirs: Block[]): { blocks: Block[]; conflicts: number } {
  const B = new Map((base || []).map((b) => [b.id, b]));
  const O = new Map(ours.map((b) => [b.id, b]));
  const T = new Map(theirs.map((b) => [b.id, b]));
  let conflicts = 0;
  const result: Block[] = [];

  for (const t of theirs) {
    const o = O.get(t.id);
    const b = B.get(t.id);
    if (!o) {
      // missing on our side: new in theirs, or deleted by us
      if (b && same(b, t)) continue; // we deleted it, they didn't touch it
      result.push(t);
      continue;
    }
    if (same(o, t)) result.push(t);
    else if (b && same(b, t)) result.push(o); // only we changed it
    else if (b && same(b, o)) result.push(t); // only they changed it
    else {
      // both changed: keep theirs, preserve ours beside it
      result.push(t);
      if (o.text !== t.text || o.type !== t.type) {
        result.push({ ...o, id: conflictId(o.id, o), taskId: null, conflictOf: t.id });
        conflicts++;
      } else {
        // only check-state/link differ: prefer the checked/linked state
        result[result.length - 1] = { ...t, checked: !!(t.checked || o.checked), taskId: t.taskId || o.taskId || null };
      }
    }
  }
  // blocks only in ours: added by us, or deleted by them
  let prevId: string | null = null;
  for (const o of ours) {
    if (T.has(o.id)) {
      prevId = o.id;
      continue;
    }
    const b = B.get(o.id);
    if (b && same(b, o)) continue; // they deleted it and we didn't edit it
    if (result.some((r) => r.id === o.id)) continue;
    const idx = prevId ? result.findIndex((r) => r.id === prevId) : -1;
    result.splice(idx + 1, 0, o);
    prevId = o.id;
    if (b) conflicts++; // they deleted a block we edited: kept
  }
  return { blocks: result, conflicts };
}
