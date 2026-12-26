import { useEffect, useRef } from 'react';
import type { EChartsOption } from 'echarts';
import { echarts, registerTheme } from './theme';

/**
 * Thin wrapper around echarts/core — no echarts-for-react dependency.
 * The page remounts when the theme changes (see layout/Shell.tsx), so a chart is always built with
 * the colours of the current mode: dark mode is a real re-theme, not a filter.
 */
export function Chart({ option, height = 260, ariaLabel, onClick, fill, highlightId }:
  { option: EChartsOption; height?: number; ariaLabel: string; onClick?: (params: any) => void;
    /** Fill the parent (which must be `position: relative` with its own height) instead of `height`. */
    fill?: boolean;
    /** Id of the series to emphasise (the others fade); null/undefined = none. */
    highlightId?: string | null }) {
  const el = useRef<HTMLDivElement>(null);
  const inst = useRef<echarts.ECharts>();
  const clickRef = useRef(onClick);
  clickRef.current = onClick;

  useEffect(() => {
    if (!el.current) return;
    inst.current = echarts.init(el.current, registerTheme(), { renderer: 'canvas' });
    inst.current.on('click', (p: any) => clickRef.current?.(p));
    // the box can change size without the window doing so (a sibling column grows): watch the box
    const ro = new ResizeObserver(() => inst.current?.resize());
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      inst.current?.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // a new option wipes the emphasis, so it is re-applied after every setOption
  const applyHighlight = (id: string | null | undefined) => {
    inst.current?.dispatchAction({ type: 'downplay' });
    if (id) inst.current?.dispatchAction({ type: 'highlight', seriesId: id });
  };
  useEffect(() => { inst.current?.setOption(option, true); applyHighlight(highlightId); },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [option]);
  useEffect(() => { applyHighlight(highlightId); }, [highlightId]);

  return <div ref={el} style={fill ? { position: 'absolute', inset: 0 } : { height }} role="img" aria-label={ariaLabel} />;
}
