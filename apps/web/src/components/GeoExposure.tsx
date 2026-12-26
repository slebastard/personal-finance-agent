import { useMemo, useState } from 'react';
import type { EChartsOption } from 'echarts';
import type { BucketRow, ReportDto } from '@pfa/contracts';
import { COUNTRY_LABELS, REGION_LABELS, eur, pct } from '../api/format';
import { bars } from '../charts/bars';
import { Chart } from '../charts/Chart';
import { palette, withAlpha } from '../charts/theme';
import { MAP_COUNTRIES, ensureWorldMap } from '../charts/worldMap';
import { Segmented, TableTwin } from './ui';

type View = 'region' | 'country';
type Exposure = ReportDto['exposure'];

const RESIDUAL = ['Other', 'Unclassified', 'Other (tail)'];
const countryName = (b: string) => COUNTRY_LABELS[b] ?? REGION_LABELS[b] ?? b;
const regionName = (b: string) => REGION_LABELS[b] ?? b;

/** Share-of-equity bands: a continuous scale would leave everything but the US almost white. */
const BANDS = [
  { lt: 0.02, label: '< 2 %', a: 0.22 },
  { gte: 0.02, lt: 0.05, label: '2 – 5 %', a: 0.42 },
  { gte: 0.05, lt: 0.15, label: '5 – 15 %', a: 0.62 },
  { gte: 0.15, lt: 0.30, label: '15 – 30 %', a: 0.82 },
  { gte: 0.30, label: '> 30 %', a: 1 },
];

interface Datum { name: string; value: number; eur: number; title: string; group?: string }

function mapOption(data: Datum[]): EChartsOption {
  ensureWorldMap();
  const base = palette.series1();
  return {
    tooltip: {
      trigger: 'item',
      formatter: (p: any) => {
        const d = p.data as Datum | undefined;
        if (!d) return `${countryName(p.name)}<br/>aucune exposition`;
        return d.group
          ? `<b>${d.title}</b> · ${eur(d.eur)} · ${pct(d.value)}<br/>${d.group}`
          : `<b>${d.title}</b><br/>${eur(d.eur)} · ${pct(d.value)}`;
      },
    },
    visualMap: {
      type: 'piecewise', left: 8, bottom: 8, itemWidth: 14, itemHeight: 10, itemGap: 4, selectedMode: false,
      textStyle: { color: palette.muted(), fontSize: 11 }, seriesIndex: 0,
      pieces: BANDS.map(({ a, ...b }) => ({ ...b, color: withAlpha(base, a) })),
    },
    series: [{
      type: 'map', map: 'world', roam: false, selectedMode: false, top: 4, bottom: 4, left: 4, right: 4,
      itemStyle: { areaColor: palette.grid(), borderColor: palette.surface(), borderWidth: 0.6 },
      emphasis: { label: { show: false }, itemStyle: { borderColor: palette.text(), borderWidth: 1 } },
      label: { show: false },
      data,
    }],
  };
}

/**
 * Geographic exposure of the equity sleeve: a world heat map you can read by broad group or by
 * country, next to the ranked bars of the same view (group view keeps the target ticks).
 */
export function GeoExposure({ ex, targets }: { ex: Exposure; targets?: Record<string, number> }) {
  const [view, setView] = useState<View>('region');

  const { data, outside } = useMemo(() => {
    const regionRows = new Map(ex.region.map((r) => [r.bucket, r]));
    if (view === 'region') {
      const d: Datum[] = Object.entries(ex.regionOfCountry ?? {}).flatMap(([c, region]) => {
        const r = regionRows.get(region);
        return r && MAP_COUNTRIES.has(c)
          ? [{ name: c, value: r.pct, eur: r.value, title: regionName(region), group: countryName(c) }] : [];
      });
      return { data: d, outside: ex.region.filter((r) => RESIDUAL.includes(r.bucket)) };
    }
    const all = ex.countryAll ?? ex.country;
    const d: Datum[] = all
      .filter((r) => MAP_COUNTRIES.has(r.bucket))
      .map((r) => ({ name: r.bucket, value: r.pct, eur: r.value, title: countryName(r.bucket) }));
    return {
      data: d,
      // residual rows, plus real countries the map is too coarse to draw
      outside: all.filter((r) => !MAP_COUNTRIES.has(r.bucket)),
    };
  }, [ex, view]);

  const rows: BucketRow[] = view === 'region' ? ex.region : ex.country;
  const naming = view === 'region' ? regionName : countryName;

  return (
    <div className="stack">
      <div className="tbl-tools">
        <Segmented label="Vue" value={view} onChange={setView}
                   options={[{ value: 'region', label: 'Groupes' }, { value: 'country', label: 'Pays' }]} />
        <span className="cap">
          Poche actions, transparisée · couverture {pct(ex.coverage.geoPct, 0)}
          {view === 'region' && targets ? ' · trait = cible' : ''}
        </span>
      </div>
      <div className="geo-grid">
        <div>
          <Chart option={mapOption(data)} height={330}
                 ariaLabel={view === 'region' ? 'Carte du monde par groupe géographique' : 'Carte du monde par pays'} />
          {outside.length > 0 && (
            <p className="cap">Hors carte : {outside.map((r) =>
              `${naming(r.bucket)} ${pct(r.pct)}`).join(' · ')}</p>)}
        </div>
        <div>
          <Chart option={bars(rows, naming, ex.equityValue, view === 'region' ? targets : undefined)}
                 height={Math.max(rows.length * 30, 120)}
                 ariaLabel={view === 'region' ? 'Classement des groupes géographiques' : 'Classement des principaux pays'} />
        </div>
      </div>
      <TableTwin head={[view === 'region' ? 'Groupe' : 'Pays', 'Montant', 'Part']}
        rows={rows.map((r) => [naming(r.bucket), eur(r.value), pct(r.pct)])} />
    </div>
  );
}
