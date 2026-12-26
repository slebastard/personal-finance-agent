import { useMemo, useState } from 'react';
import type { EChartsOption } from 'echarts';
import type { BucketRow, PositionDto } from '@pfa/contracts';
import { ENVELOPE_LABELS, eur, pct } from '../api/format';
import { Chart } from '../charts/Chart';
import { palette } from '../charts/theme';
import { Card, TableTwin } from './ui';

/** Colour follows the ENVELOPE, never its rank: adding or emptying one never repaints the others.
 *  The ring is drawn in slot order, which keeps neighbouring hues to the validated adjacent pairs. */
const ENVELOPE_SLOT: Record<string, number> = {
  pea: 1, assurance_vie: 2, livret_a: 3, current: 4, ldds: 5, per: 6, cto: 7, pea_pme: 8,
};

/** The palette validates 8 categorical hues. Inside an envelope the 7 biggest lines take one each;
 *  smaller ones share the neutral grey (their name stays in the tooltip and the table). */
const LINE_COLOURS = 7;

const envName = (e: string) => ENVELOPE_LABELS[e] ?? e;
const shorten = (s: string, n = 26) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

interface Slice {
  name: string; value: number; colour: string; ink: string;
  /** Shared grey: no legend entry. */
  neutral?: boolean;
  /** Envelope to open when this slice is clicked (top level only). */
  drill?: string;
}

function donut(slices: Slice[], centre?: { title: string; value: string }): EChartsOption {
  const many = slices.filter((s) => !s.neutral).length > 4;
  return {
    tooltip: { trigger: 'item', formatter: (p: any) =>
      `<b>${eur(p.value)}</b> · ${pct(p.percent / 100)}<br/>${p.name}` },
    // a grey slice has no legend entry: it would be a column of identical swatches
    legend: { bottom: 0, selectedMode: false, textStyle: { color: palette.muted() },
              formatter: shorten,
              data: slices.filter((s) => !s.neutral).map((s) => s.name) },
    ...(centre ? { title: { text: centre.title, subtext: centre.value, left: 'center', top: many ? '30%' : '34%',
      textAlign: 'center', itemGap: 4,
      textStyle: { color: palette.muted(), fontSize: 12, fontWeight: 400 },
      subtextStyle: { color: palette.text(), fontSize: 18, fontWeight: 500 } } } : {}),
    series: [{
      // a longer legend (one entry per line of an envelope) takes more room: shrink the ring to match
      type: 'pie', radius: many ? ['52%', '74%'] : ['58%', '82%'], center: ['50%', many ? '38%' : '42%'],
      // 2px surface gap between slices — a gap, never a stroked border
      itemStyle: { borderColor: palette.surface(), borderWidth: 2 },
      label: { show: true, position: 'inside', formatter: (p: any) =>
        p.percent >= 7 ? `${Math.round(p.percent)} %` : '',
        fontSize: 12, fontWeight: 600 },
      labelLine: { show: false },
      data: slices.map((s) => ({
        name: s.name, value: s.value, drill: s.drill,
        itemStyle: { color: s.colour }, label: { color: s.ink },
        cursor: s.drill ? 'pointer' : 'default',
      })),
    }],
  };
}

/**
 * "Par enveloppe": a ring of the envelopes; a click on one swaps it for a ring of the lines it
 * holds, with a way back. Display only — every amount comes from the report.
 */
export function EnvelopeBreakdown({ envelopes, positions }:
  { envelopes: BucketRow[]; positions: PositionDto[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  // an envelope that vanished after a sync falls back to the overview instead of an empty ring
  const open = selected && envelopes.some((e) => e.bucket === selected && e.value > 0) ? selected : null;

  const top = useMemo(() => {
    // Ordered by palette SLOT, not by value: the ring's neighbours are then exactly the palette's
    // documented adjacent pairs, which keeps the weak orange/yellow pair opposite instead of
    // touching. Sorting by value would make that adjacency a matter of luck.
    return envelopes.filter((r) => r.value > 0)
      .sort((a, b) => (ENVELOPE_SLOT[a.bucket] ?? 99) - (ENVELOPE_SLOT[b.bucket] ?? 99));
  }, [envelopes]);

  const lines = useMemo(() => open
    ? positions.filter((p) => p.envelope === open && p.value > 0).sort((a, b) => b.value - a.value)
    : [], [positions, open]);

  const option = useMemo(() => {
    if (!open) {
      return donut(top.map((r) => {
        const slot = ENVELOPE_SLOT[r.bucket] ?? 8;
        return { name: envName(r.bucket), value: r.value, drill: r.bucket,
                 colour: palette.cat(slot), ink: palette.catInk(slot) };
      }));
    }
    const total = envelopes.find((e) => e.bucket === open)!.value;
    return donut(lines.map((p, i) => i < LINE_COLOURS
      ? { name: p.name, value: p.value, colour: palette.cat(i + 1), ink: palette.catInk(i + 1) }
      : { name: p.name, value: p.value, colour: palette.axis(), ink: palette.text(), neutral: true }),
      { title: envName(open), value: eur(total) });
  }, [open, top, lines, envelopes]);

  return (
    <Card title="Par enveloppe" className="fill"
          caption={open
            ? <span className="crumb">
                <button type="button" className="link-btn first" onClick={() => setSelected(null)}>
                  ← Toutes les enveloppes</button>
                {' · '}composition de <b>{envName(open)}</b>, ligne par ligne
              </span>
            : 'Part du total · cliquez sur une enveloppe pour voir son contenu'}>
      <div className="fill-chart" style={{ minHeight: 340 }}>
        <Chart option={option} fill
               onClick={(p) => { if (!open && p?.data?.drill) setSelected(p.data.drill); }}
               ariaLabel={open ? `Composition de ${envName(open)}` : 'Répartition par enveloppe'} />
      </div>
      {open && lines.length > LINE_COLOURS && (
        <p className="cap">Les parts grises sont les plus petites lignes : leur nom apparaît au survol et dans le tableau.</p>)}
      {open && lines.length === 1 && (
        <p className="cap">Cette enveloppe ne contient qu'une ligne.</p>)}
      {open
        ? <TableTwin head={['Ligne', 'Montant', 'Poids du patrimoine']}
            rows={lines.map((p) => [p.name, eur(p.value), pct(p.weight)])} />
        : <TableTwin head={['Enveloppe', 'Montant', 'Part']}
            rows={top.map((e) => [
              // a real button, so the drill-down is reachable without a mouse
              <button type="button" className="link-btn first" onClick={() => setSelected(e.bucket)}>
                {envName(e.bucket)}</button>,
              eur(e.value), pct(e.pct)])} />}
    </Card>
  );
}
