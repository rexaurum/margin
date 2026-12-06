// Picking things up with a mouse (move a little) or a finger (hold, so a swipe
// still scrolls). Used by the calendar and project boards.

import { useEffect, useRef, type PointerEvent as RPointerEvent, type RefObject } from 'react';

const HOLD_MS = 300;

export interface DragHandlers {
  /** picked up, or moved to x, y */
  move: (x: number, y: number) => void;
  drop: (x: number, y: number) => void;
  /** always called last, dropped or not */
  end: () => void;
  /** every frame while held; for scrolling at the edges */
  frame?: (x: number, y: number) => void;
  /** a small handle starts at once, even for a finger */
  immediate?: boolean;
}

export function usePickup(rootRef: RefObject<HTMLElement>, deps: unknown[] = []) {
  const active = useRef(false);
  const justDropped = useRef(0);
  const stop = useRef<() => void>(() => {});

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    // once something is picked up, the finger moves it instead of scrolling
    const block = (e: Event) => { if (active.current && e.cancelable) e.preventDefault(); };
    el.addEventListener('touchmove', block, { passive: false });
    el.addEventListener('contextmenu', block);
    return () => { el.removeEventListener('touchmove', block); el.removeEventListener('contextmenu', block); stop.current(); };
  }, deps);

  const pickup = (e: RPointerEvent, h: DragHandlers) => {
    if (e.button !== 0 || active.current) return;
    stop.current();
    const id = e.pointerId;
    const hold = e.pointerType !== 'mouse' && !h.immediate;
    const x0 = e.clientX, y0 = e.clientY;
    let x = x0, y = y0, raf = 0;
    const loop = () => { h.frame?.(x, y); raf = requestAnimationFrame(loop); };
    const begin = () => {
      active.current = true;
      if (hold) navigator.vibrate?.(12);
      h.move(x, y);
      raf = requestAnimationFrame(loop);
    };
    const timer = hold ? setTimeout(begin, HOLD_MS) : undefined;
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      x = ev.clientX; y = ev.clientY;
      if (active.current) return h.move(x, y);
      const far = Math.hypot(x - x0, y - y0);
      if (hold) { if (far > 8) end(); } // it's a scroll
      else if (far > 4) begin();
    };
    const end = () => {
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('keydown', onEsc, true);
      if (active.current) justDropped.current = Date.now();
      active.current = false;
      stop.current = () => {};
      h.end();
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      if (active.current) h.drop(x, y);
      end();
    };
    const onEsc = (ev: KeyboardEvent) => { if (ev.key === 'Escape' && active.current) { ev.stopPropagation(); end(); } };
    stop.current = end;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', end);
    window.addEventListener('keydown', onEsc, true);
  };

  /** the click that follows a drop isn't a tap */
  const swallowClick = () => Date.now() - justDropped.current < 350;
  return { pickup, swallowClick };
}

/** the drop area under a point, looking past an Undo message that covers it */
export const zoneAt = (root: HTMLElement | null, x: number, y: number, selector: string) =>
  document.elementsFromPoint(x, y).find((el) => root?.contains(el))?.closest<HTMLElement>(selector) ?? null;
