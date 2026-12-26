import type { EChartsOption } from 'echarts';
import type { TimeseriesDto } from '@pfa/contracts';
import { eur } from '../api/format';
import { echarts, palette, withAlpha } from './theme';

/** Series colours follow the entity in a fixed order (never cycled): the 9th and later lines are neutral grey. */
const catColor = (i: number) => (i < 8 ? palette.cat(i + 1) : palette.muted());

const frDate = (iso: string) => iso.split('-').reverse().join('/');
const timeAxis = () => ({
  type: 'time' as const, axisLabel: { color: palette.muted(), hideOverlap: true },
  axisLine: { lineStyle: { color: palette.axis() } }, axisTick: { show: false },
  splitLine: { show: false },
});

/** Total value across synchronisations. A drop can be a closed account, not a loss: see the caption. */
export function totalOption(history: { asOf: string; total: number }[]): EChartsOption {
  const line = palette.series1();
  return {
    grid: { left: 8, right: 64, top: 24, bottom: 8, containLabel: true },
    xAxis: timeAxis(),
    // fixed 0 – 200 000 €; the top only moves if the wealth ever goes past it, so the curve is never clipped
    yAxis: { type: 'value', min: 0, interval: 50_000,
             max: (v: { max: number }) => Math.max(200_000, Math.ceil(v.max / 50_000) * 50_000),
             axisLabel: { color: palette.muted(), formatter: (v: number) => eur(v) },
             splitLine: { lineStyle: { color: palette.grid() } } },
    tooltip: { trigger: 'axis', formatter: (p: any) => `${frDate(p[0].value[0])}<br/><b>${eur(p[0].value[1])}</b>` },
    series: [{
      type: 'line', data: history.map((h) => [h.asOf, h.total]),
      lineStyle: { width: 2, color: line }, symbolSize: 9,
      itemStyle: { color: line, borderColor: palette.surface(), borderWidth: 2 },
      areaStyle: { color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
        { offset: 0, color: withAlpha(line, 0.26) }, { offset: 1, color: withAlpha(line, 0) }]) },
      endLabel: { show: true, formatter: (p: any) => eur(p.value[1]), color: palette.text(), fontSize: 12, distance: 8 },
    }],
  };
}

/**
 * Lines with a price API, indexed to 100 on the base date: they are comparable on one axis.
 * `order` is the full list the colours are assigned from: when only some lines are drawn (a filter),
 * each keeps its own colour instead of the palette being re-dealt. Series ids are the ISINs, which
 * is what lets a hovered table row highlight its curve.
 */
export function indexOption(market: TimeseriesDto['market'],
                            order: TimeseriesDto['market'] = market): EChartsOption {
  const colourOf = (isin: string) => catColor(Math.max(order.findIndex((m) => m.isin === isin), 0));
  return {
    grid: { left: 8, right: 16, top: 56, bottom: 8, containLabel: true },
    legend: { type: 'scroll', top: 0, data: market.map((m) => m.name) },
    xAxis: timeAxis(),
    yAxis: { type: 'value', scale: true, axisLabel: { color: palette.muted() },
             splitLine: { lineStyle: { color: palette.grid() } } },
    tooltip: { trigger: 'axis', valueFormatter: (v: any) => (typeof v === 'number' ? v.toFixed(1) : String(v)),
               formatter: (ps: any) => `${frDate(ps[0].value[0])}<br/>` + [...ps]
                 .sort((a: any, b: any) => b.value[1] - a.value[1])
                 .map((p: any) => `${p.marker} ${p.seriesName} <b>${p.value[1].toFixed(1)}</b>`).join('<br/>') },
    series: market.map((m, i) => ({
      id: m.isin, name: m.name, type: 'line' as const, data: m.points, showSymbol: false, symbolSize: 7,
      lineStyle: { width: 2, color: colourOf(m.isin) }, itemStyle: { color: colourOf(m.isin) },
      emphasis: { focus: 'series' as const, lineStyle: { width: 3.5 } },
      blur: { lineStyle: { opacity: 0.2 } },
      ...(i === 0 ? { markLine: { silent: true, symbol: 'none', label: { show: false },
        lineStyle: { color: palette.axis(), type: 'solid' as const, width: 1 }, data: [{ yAxis: 100 }] } } : {}),
    })),
  };
}

/** One small chart per line without price API: its value at each synchronisation, in euros. */
export function syncedOption(points: [string, number][]): EChartsOption {
  const line = palette.series1();
  return {
    grid: { left: 4, right: 52, top: 10, bottom: 4, containLabel: true },
    xAxis: timeAxis(),
    yAxis: { type: 'value', scale: true, splitNumber: 2,
             axisLabel: { color: palette.muted(), fontSize: 10, formatter: (v: number) => eur(v) },
             splitLine: { lineStyle: { color: palette.grid() } } },
    tooltip: { trigger: 'axis', formatter: (p: any) => `${frDate(p[0].value[0])}<br/><b>${eur(p[0].value[1])}</b>` },
    series: [{ type: 'line', data: points, symbolSize: 7, lineStyle: { width: 2, color: line },
               itemStyle: { color: line, borderColor: palette.surface(), borderWidth: 2 } }],
  };
}

/**
 * Unit price (left axis, API) with the value I own at each synchronisation (right axis). Two scales on
 * one plot is deliberate here (requested): axis labels wear their series colour so neither can be misread.
 */
export function priceAndValueOption(price: [string, number][], history: { asOf: string; value: number }[]): EChartsOption {
  const pc = palette.series1();
  const vc = palette.cat(2);
  return {
    grid: { left: 8, right: 8, top: 40, bottom: 8, containLabel: true },
    legend: { top: 0, data: ['Cours unitaire (API)', 'Valeur détenue (synchronisations)'] },
    xAxis: timeAxis(),
    yAxis: [
      { type: 'value', scale: true, position: 'left',
        axisLabel: { color: pc, formatter: (v: number) => eur(v, 2) },
        splitLine: { lineStyle: { color: palette.grid() } } },
      { type: 'value', scale: true, position: 'right',
        axisLabel: { color: vc, formatter: (v: number) => eur(v) }, splitLine: { show: false } },
    ],
    tooltip: { trigger: 'axis', formatter: (ps: any) => `${frDate(ps[0].value[0])}<br/>` + ps.map((p: any) =>
      `${p.marker} ${p.seriesName} <b>${eur(p.value[1], p.seriesIndex === 0 ? 2 : 0)}</b>`).join('<br/>') },
    series: [
      { name: 'Cours unitaire (API)', type: 'line', yAxisIndex: 0, data: price, showSymbol: false,
        lineStyle: { width: 2, color: pc }, itemStyle: { color: pc } },
      { name: 'Valeur détenue (synchronisations)', type: 'line', yAxisIndex: 1, data: history.map((h) => [h.asOf, h.value]),
        symbolSize: 9, lineStyle: { width: 2, color: vc },
        itemStyle: { color: vc, borderColor: palette.surface(), borderWidth: 2 } },
    ],
  };
}
