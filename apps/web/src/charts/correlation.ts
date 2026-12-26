import type { EChartsOption } from 'echarts';
import type { CorrelationDto } from '@pfa/contracts';
import { palette } from './theme';

type Window = CorrelationDto['windows'][number];

/** "Amundi MSCI World Swap UCITS ETF EUR Acc" -> "Amundi MSCI World": enough to tell lines apart on an axis. */
export const shortName = (n: string, max = 22) => {
  const s = n.replace(/\b(UCITS|ETF|Acc|Dist|Swap|EUR)\b/gi, '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};
const fr = (v: number) => v.toFixed(2).replace('.', ',');

/**
 * Heat map of the coefficients of the chosen lines. `picked` are indices into the full matrix, so a
 * subset is a sub-matrix: a pairwise coefficient does not depend on which other lines are shown.
 * Blue = moves the other way, empty = not enough common history (see the tooltip).
 */
export function correlationOption(lines: CorrelationDto['lines'], w: Window, picked: number[],
                                  minObs: number): EChartsOption {
  const names = picked.map((i) => shortName(lines[i]!.name));
  const data = picked.flatMap((i, row) => picked.map((j, col) => {
    const v = w.matrix[i]![j]!;
    return { value: [col, row, v === null ? '-' : v] as [number, number, number | string], v, n: w.obs[i]![j]!,
             a: lines[i]!.name, b: lines[j]!.name };
  }));
  const axis = { type: 'category' as const, data: names, splitArea: { show: false },
                 axisLine: { show: false }, axisTick: { show: false },
                 axisLabel: { color: palette.muted(), fontSize: 11, interval: 0 } };
  return {
    grid: { left: 8, right: 8, top: 8, bottom: 44, containLabel: true },
    xAxis: { ...axis, position: 'top', axisLabel: { ...axis.axisLabel, rotate: 40 } },
    yAxis: { ...axis, inverse: true },
    tooltip: {
      formatter: (p: any) => {
        const d = p.data;
        const head = `${d.a}<br/>× ${d.b}<br/>`;
        return d.v === null
          ? `${head}pas assez d'historique commun (${d.n} semaines, minimum ${minObs})`
          : `${head}<b>${fr(d.v)}</b> · ${d.n} semaines`;
      },
    },
    visualMap: {
      min: -1, max: 1, calculable: false, orient: 'horizontal', left: 'center', bottom: 0,
      itemWidth: 12, itemHeight: 150, text: ['+1', '−1'], textStyle: { color: palette.muted(), fontSize: 11 },
      inRange: { color: [palette.cat(3), palette.grid(), palette.series1()] },
    },
    series: [{
      type: 'heatmap', data,
      itemStyle: { borderColor: palette.surface(), borderWidth: 2, borderRadius: 3 },
      label: { show: true, fontSize: 11, color: palette.text(),
               formatter: (p: any) => (p.data.v === null ? '' : fr(p.data.v)) },
      emphasis: { itemStyle: { borderColor: palette.text(), borderWidth: 1 } },
    }],
  };
}
