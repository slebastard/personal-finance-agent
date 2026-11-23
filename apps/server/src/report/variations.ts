import type { VariationsDto, VariationCell } from '@pfa/contracts';

/**
 * Per-line variation over L7D / LM / L3M / LY. Mirror of `variations()` in pfa/analytics.py (the
 * oracle: parity.test.ts compares every cell). API price history first; otherwise an interpolation
 * between the sync snapshots, flagged as an estimate. Never extrapolates.
 */
export type Series = [string, number][];

export const HORIZONS: Record<keyof VariationsDto, ['days' | 'months', number]> = {
  l7d: ['days', 7], lm: ['months', 1], l3m: ['months', 3], ly: ['months', 12],
};
const API_MAX_STALENESS_DAYS = 7;
const DAY_MS = 86_400_000;

const toMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((toMs(a) - toMs(b)) / DAY_MS);

/** `n` days or calendar months before `iso`, the day clamped to the month's length. */
export function shiftBack(iso: string, unit: 'days' | 'months', n: number): string {
  if (unit === 'days') return toIso(toMs(iso) - n * DAY_MS);
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const idx = y * 12 + (m - 1) - n;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

export function priceOn(series: Series, day: string): [string, number] | null {
  if (!series.length || series[0]![0] > day) return null;
  let best: [string, number] | null = null;
  for (const p of series) {
    if (p[0] > day) break;
    best = p;
  }
  if (!best || daysBetween(day, best[0]) > API_MAX_STALENESS_DAYS) return null;
  return best;
}

function interpolate(series: Series, day: string): [number, string, string] | null {
  let before: [string, number] | null = null;
  let after: [string, number] | null = null;
  for (const p of series) {
    if (p[0] <= day) before = p;
    if (p[0] >= day && after === null) after = p;
  }
  if (!before || !after) return null;
  if (before[0] === after[0]) return [before[1], before[0], after[0]];
  const w = daysBetween(day, before[0]) / daysBetween(after[0], before[0]);
  return [before[1] + (after[1] - before[1]) * w, before[0], after[0]];
}

export function lineVariations(asOf: string, snapshots: Series, api: Series | undefined): VariationsDto {
  const out = {} as VariationsDto;
  for (const [label, [unit, n]] of Object.entries(HORIZONS) as [keyof VariationsDto, ['days' | 'months', number]][]) {
    const target = shiftBack(asOf, unit, n);
    let cell: VariationCell | null = null;
    if (api?.length) {
      const now = priceOn(api, asOf);
      const past = priceOn(api, target);
      if (now && past) cell = { pct: now[1] / past[1] - 1, source: 'api', points: [past[0], now[0]] };
    }
    if (!cell) {
      const est = interpolate(snapshots, target);
      const cur = snapshots.at(-1)?.[1];
      if (est && est[0] && cur !== undefined) {
        cell = { pct: cur / est[0] - 1, source: 'interpolated', points: [est[1], est[2]] };
      }
    }
    out[label] = cell;
  }
  return out;
}
