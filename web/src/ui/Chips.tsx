import type { Parsed } from '@margin/shared';
import { I } from './icons';

const kindLabel: Record<string, string> = {
  date: 'Date', time: 'Time', duration: 'Duration', deadline: 'Deadline', recurrence: 'Repeats', project: 'Project', label: 'Label', priority: 'Priority',
};

/** recognised fields as removable chips; removing one keeps the words as text */
export function Chips({ parsed, onLiteral, showInbox }: { parsed: Parsed; onLiteral: (span: [number, number]) => void; showInbox?: boolean }) {
  return (
    <div className="chips" aria-live="polite">
      {parsed.tokens.map((t) => (
        <span key={t.start} className={`chip${t.kind === 'deadline' ? ' deadline' : ''}`}>
          <span className="sr-only">{kindLabel[t.kind]}: </span>
          {t.display}
          <button type="button" onClick={() => onLiteral([t.start, t.end])} aria-label={`Keep “${t.text}” as text instead of ${kindLabel[t.kind].toLowerCase()}`} title={`Keep “${t.text}” as text`}>
            <I.x />
          </button>
        </span>
      ))}
      {showInbox && !parsed.projectId && !parsed.projectName && <span className="chip neutral">Inbox</span>}
    </div>
  );
}
