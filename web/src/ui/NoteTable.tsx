import { useRef } from 'react';
import { formatTable, parseTable } from '@margin/shared';
import { Menu } from './Menu';

export function NoteTable({ text, readOnly, onChange, onRemove, onBlur }: { text: string; readOnly: boolean; onChange: (t: string) => void; onRemove: () => void; onBlur: () => void }) {
  const rows = parseTable(text);
  const at = useRef<[number, number]>([0, 0]); // last cell used; row and column actions apply there
  const box = useRef<HTMLDivElement>(null);
  const save = (r: string[][]) => onChange(formatTable(r));
  const focus = (r: number, c: number) => requestAnimationFrame(() => box.current?.querySelector<HTMLInputElement>(`[data-cell="${r}:${c}"]`)?.focus());
  const addRow = (i: number) => { save([...rows.slice(0, i), rows[0].map(() => ''), ...rows.slice(i)]); focus(i, 0); };
  const here = () => ({ r: Math.min(at.current[0], rows.length - 1), c: Math.min(at.current[1], rows[0].length - 1) });
  return (
    <div className="note-table" ref={box}>
      <div className="scroll">
        <table>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((v, j) => {
                  const Cell = i ? 'td' : 'th';
                  return (
                    <Cell key={j}>
                      <input data-cell={`${i}:${j}`} value={v} readOnly={readOnly} size={Math.max(6, Math.min(28, v.length + 1))} aria-label={`${i ? `Row ${i}` : 'Heading'}, column ${j + 1}`} placeholder={i ? '' : 'Heading'}
                        onFocus={() => { at.current = [i, j]; }} onBlur={onBlur}
                        onChange={(e) => save(rows.map((x, a) => (a === i ? x.map((y, b) => (b === j ? e.target.value : y)) : x)))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); if (i === rows.length - 1) addRow(rows.length); else focus(i + 1, j); }
                          if (e.key === 'ArrowDown' && i < rows.length - 1) { e.preventDefault(); focus(i + 1, j); }
                          if (e.key === 'ArrowUp' && i > 0) { e.preventDefault(); focus(i - 1, j); }
                        }} />
                    </Cell>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!readOnly && (
        <Menu label="Table options">
          <button onClick={() => addRow(here().r + 1)}>Add row below</button>
          <button onClick={() => { const { r, c } = here(); save(rows.map((x) => [...x.slice(0, c + 1), '', ...x.slice(c + 1)])); focus(r, c + 1); }}>Add column after</button>
          {rows.length > 1 && <button onClick={() => { const { r } = here(); save(rows.filter((_, i) => i !== r)); }}>Delete this row</button>}
          {rows[0].length > 1 && <button onClick={() => { const { c } = here(); save(rows.map((x) => x.filter((_, j) => j !== c))); }}>Delete this column</button>}
          <button className="danger" onClick={onRemove}>Delete table</button>
        </Menu>
      )}
    </div>
  );
}
