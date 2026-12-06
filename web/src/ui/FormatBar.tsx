import { useEffect, type ReactNode } from 'react';
import { isList, type Block, type BlockType } from '@margin/shared';
import { I } from './icons';

export type FormatAction = 'b' | 'i' | 's' | 'code' | 'link' | 'note' | 'in' | 'out' | 'table' | 'divider' | 'tasks';
const TYPES: [BlockType, string][] = [['p', 'Text'], ['h1', 'Heading 1'], ['h2', 'Heading 2'], ['h3', 'Heading 3'], ['bullet', 'Bullets'], ['number', 'Numbers'], ['check', 'Checklist'], ['quote', 'Quote'], ['code', 'Code']];

/** formatting for the line being edited; sits above the on-screen keyboard */
export function FormatBar({ block, onType, onAction, onLeave }: { onLeave: () => void; block: Block; onType: (t: BlockType) => void; onAction: (a: FormatAction) => void }) {
  useEffect(() => {
    const v = window.visualViewport;
    if (!v) return;
    const set = () => document.documentElement.style.setProperty('--kb', `${Math.max(0, Math.round(innerHeight - v.height - v.offsetTop))}px`);
    set();
    v.addEventListener('resize', set);
    v.addEventListener('scroll', set);
    return () => { v.removeEventListener('resize', set); v.removeEventListener('scroll', set); document.documentElement.style.removeProperty('--kb'); };
  }, []);
  // keep the caret where it is when a button is pressed
  const btn = (a: FormatAction, label: string, children: ReactNode) => (
    <button key={a} className="fmt" aria-label={label} title={label} onMouseDown={(e) => e.preventDefault()} onClick={() => onAction(a)}>{children}</button>
  );
  const code = block.type === 'code';
  return (
    <div className="format-bar" role="toolbar" aria-label="Formatting" onBlur={(e) => { if (!(e.relatedTarget as HTMLElement | null)?.closest('.editor, .format-bar')) onLeave(); }}>
      <select aria-label="Line type" value={block.type} onChange={(e) => onType(e.target.value as BlockType)}>{TYPES.map(([t, l]) => <option key={t} value={t}>{l}</option>)}</select>
      {!code && (
        <>
          {btn('b', 'Bold', <><b>B</b></>)}{btn('i', 'Italic', <><i className="serif">I</i></>)}{btn('s', 'Strikethrough', <><s>S</s></>)}
          {btn('note', 'Link to a note', <>[[ ]]</>)}{btn('link', 'Web link', <><I.link width={17} height={17} /></>)}
        </>
      )}
      {isList(block.type) && <>{btn('out', 'Move out', <>⇤</>)}{btn('in', 'Nest under the line above', <>⇥</>)}</>}
      {!code && btn('code', 'Code text', <><span style={{ fontFamily: 'monospace' }}>{'<>'}</span></>)}
      {btn('table', 'Insert table', <><I.table /></>)}{btn('divider', 'Insert divider', <>—</>)}
      {btn('tasks', 'Make tasks from lines', <><I.select /></>)}
    </div>
  );
}
