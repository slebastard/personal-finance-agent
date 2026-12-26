import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Two panes side by side with a draggable divider. The share of the left pane is kept in the
 * browser (a display preference, nothing about the portfolio). The divider is a real `separator`
 * widget: focus it and use ←/→ (Maj = bigger steps), Début/Fin for the limits; a double click resets.
 * Below 980 px the panes simply stack and the divider disappears (see `.hsplit` in theme.css).
 */
export function SplitPane({ left, right, storageKey, initial = 0.4, min = 0.22, max = 0.7, label }:
  { left: ReactNode; right: ReactNode; storageKey: string; initial?: number; min?: number; max?: number;
    label: string }) {
  const [share, setShare] = useState(() => {
    const saved = Number(localStorage.getItem(storageKey));
    return Number.isFinite(saved) && saved > 0 ? clamp(saved, min, max) : initial;
  });
  const [dragging, setDragging] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => { localStorage.setItem(storageKey, String(share)); }, [storageKey, share]);

  const moveTo = useCallback((clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (r && r.width > 0) setShare(clamp((clientX - r.left) / r.width, min, max));
  }, [min, max]);

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);   // keeps the drag even when the pointer leaves the handle
    setDragging(true);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => { if (dragging) moveTo(e.clientX); };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.releasePointerCapture(e.pointerId);
    setDragging(false);
  };
  const onKey = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    if (e.key === 'ArrowLeft') setShare((s) => clamp(s - step, min, max));
    else if (e.key === 'ArrowRight') setShare((s) => clamp(s + step, min, max));
    else if (e.key === 'Home') setShare(min);
    else if (e.key === 'End') setShare(max);
    else return;
    e.preventDefault();
  };

  return (
    <div ref={box} className={dragging ? 'hsplit dragging' : 'hsplit'}
         style={{ ['--cols' as string]: `minmax(0, ${share}fr) 14px minmax(0, ${1 - share}fr)` }}>
      <div className="pane">{left}</div>
      <div className="hsplit-handle" role="separator" aria-orientation="vertical" aria-label={label}
           aria-valuemin={Math.round(min * 100)} aria-valuemax={Math.round(max * 100)}
           aria-valuenow={Math.round(share * 100)} tabIndex={0}
           onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
           onKeyDown={onKey} onDoubleClick={() => setShare(initial)}
           title="Glisser pour ajuster · double-clic pour revenir à l'équilibre d'origine">
        <span aria-hidden="true" />
      </div>
      <div className="pane">{right}</div>
    </div>
  );
}
