import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

export interface TabDef { id: string; label: string; render: () => ReactNode }

/**
 * Tabs with the ARIA tab pattern: arrows move between tabs, Home/End jump. Only the active panel is
 * mounted, which also means a chart is built when its tab opens — at its real size, not hidden.
 */
export function Tabs({ tabs, label, fill }:
  { tabs: TabDef[]; label: string;
    /** Take the height of the parent: the active panel then scrolls on its own. */
    fill?: boolean }) {
  const [active, setActive] = useState(tabs[0]!.id);
  const uid = useId();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  const go = (i: number) => {
    const t = tabs[(i + tabs.length) % tabs.length]!;
    setActive(t.id);
    refs.current[t.id]?.focus();
  };
  const onKey = (e: KeyboardEvent, i: number) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); go(i + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(i - 1); }
    else if (e.key === 'Home') { e.preventDefault(); go(0); }
    else if (e.key === 'End') { e.preventDefault(); go(tabs.length - 1); }
  };
  const current = tabs.find((t) => t.id === active) ?? tabs[0]!;

  return (
    <div className={fill ? 'tabs fill-tabs' : 'tabs'}>
      <div className="tablist" role="tablist" aria-label={label}>
        {tabs.map((t, i) => (
          <button key={t.id} type="button" role="tab" className="tab"
                  id={`${uid}-tab-${t.id}`} aria-controls={`${uid}-panel-${t.id}`}
                  aria-selected={t.id === current.id} tabIndex={t.id === current.id ? 0 : -1}
                  ref={(el) => { refs.current[t.id] = el; }}
                  onClick={() => setActive(t.id)} onKeyDown={(e) => onKey(e, i)}>
            {t.label}
          </button>))}
      </div>
      <div role="tabpanel" className="tabpanel" id={`${uid}-panel-${current.id}`}
           aria-labelledby={`${uid}-tab-${current.id}`}>
        {current.render()}
      </div>
    </div>
  );
}
