import { useEffect, useRef, type ReactNode } from 'react';
import { I } from './icons';

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const from = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close.current();
    window.addEventListener('keydown', k);
    return () => { window.removeEventListener('keydown', k); from?.focus?.(); };
  }, []);
  return (
    <div className="scrim" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet board-sheet" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <div className="sheet-top"><h2>{title}</h2><button className="icon-btn" aria-label="Close" onClick={onClose}><I.x width={18} height={18} /></button></div>
        {children}
      </div>
    </div>
  );
}
