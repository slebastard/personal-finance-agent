import type { EChartsOption } from 'echarts';
import type { BucketRow } from '@pfa/contracts';
import { eur, pct } from '../api/format';
import { palette } from './theme';
import { tickSeries } from './ticks';

/** Horizontal bars of look-through buckets; the optional ticks mark the target of each bucket. */
export function bars(rows: BucketRow[], naming: (b: string) => string, total: number,
              targets?: Record<string, number>): EChartsOption {
  const data = [...rows].reverse();
  return {
    grid: { left: 140, right: 64, top: 6, bottom: 6, containLabel: false },
    xAxis: { type: 'value',
             max: Math.max(...rows.map((r) => r.pct), ...Object.values(targets ?? {}), 0.01), axisLabel: { show: false },
             splitLine: { show: false } },
    yAxis: { type: 'category', data: data.map((r) => naming(r.bucket)),
             axisLabel: { color: palette.muted(), fontSize: 12 } },
    tooltip: {
      trigger: 'item',
      formatter: (p: any) => {
        const r = data[p.dataIndex]!;
        const t = targets?.[r.bucket];
        return `<b>${eur(r.value)}</b> · ${pct(r.pct)}${naming(r.bucket) ? ` — ${naming(r.bucket)}` : ''}`
          + (t !== undefined ? `<br/>cible ${pct(t)}` : '');
      },
    },
    series: [{
      type: 'bar', barWidth: 16,
      // 4px rounded data-end, square at the baseline
      itemStyle: {
        borderRadius: [0, 4, 4, 0],
        color: (p: any) => ['Unclassified', 'Other', 'Other (tail)'].includes(data[p.dataIndex]!.bucket)
          ? palette.axis() : palette.series1(),
      },
      label: { show: true, position: 'right', color: palette.text(), fontSize: 12,
               formatter: (p: any) => pct(data[p.dataIndex]!.pct) },
      data: data.map((r) => r.pct),
    }, ...(targets
      ? [tickSeries(data.flatMap((r) => targets[r.bucket] !== undefined
          ? [[targets[r.bucket]!, naming(r.bucket)] as [number, string]] : []))]
      : [])],
  };
}
