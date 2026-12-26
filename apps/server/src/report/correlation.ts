import type { CorrelationDto } from '@pfa/contracts';
import { priceOn, type Series } from './variations';

/**
 * Mirror of `correlation()` in pfa/analytics.py (the oracle; parity.test.ts compares every cell).
 * Pearson coefficient of the WEEKLY returns of each pair of lines — returns, not price levels, which
 * would correlate any two rising curves. Weeks are sampled every 7 days back from `asOf`.
 */
export const CORR_STEP_DAYS = 7;
export const CORR_MIN_OBS = 20;
const WINDOWS: [string, string, number | null][] = [['1y', '1 an', 364], ['all', "Tout l'historique", null]];
const DAY_MS = 86_400_000;
const toMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function pearson(xs: number[], ys: number[]): number | null {
  const n = xs.length;
  if (n < 2) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0; let syy = 0; let sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i]! - mx) ** 2;
    syy += (ys[i]! - my) ** 2;
    sxy += (xs[i]! - mx) * (ys[i]! - my);
  }
  if (sxx <= 0 || syy <= 0) return null;
  return Math.min(1, Math.max(-1, sxy / Math.sqrt(sxx * syy)));
}

export function corrMatrix(prices: Map<string, Series>, asOf: string, windowDays: number | null) {
  const isins = [...prices.keys()];
  const end = toMs(asOf);
  const floor = windowDays !== null ? end - windowDays * DAY_MS
    : isins.length ? toMs(isins.map((i) => prices.get(i)![0]![0]).sort()[0]!) : end;
  const dates: string[] = [];
  for (let d = end; d >= floor; d -= CORR_STEP_DAYS * DAY_MS) dates.push(toIso(d));
  const rets = new Map<string, Map<number, number>>();
  for (const [isin, series] of prices) {
    const px = dates.map((day) => priceOn(series, day));
    const r = new Map<number, number>();
    for (let k = 0; k < dates.length - 1; k++) {
      const a = px[k]; const b = px[k + 1];
      if (a && b && b[1] !== 0) r.set(k, a[1] / b[1] - 1);
    }
    rets.set(isin, r);
  }
  const n = isins.length;
  const matrix: (number | null)[][] = Array.from({ length: n }, () => Array<number | null>(n).fill(null));
  const obs: number[][] = Array.from({ length: n }, () => Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const a = rets.get(isins[i]!)!; const b = rets.get(isins[j]!)!;
      const ks = [...a.keys()].filter((k) => b.has(k)).sort((x, y) => x - y);
      obs[i]![j] = ks.length;
      if (ks.length >= CORR_MIN_OBS) matrix[i]![j] = pearson(ks.map((k) => a.get(k)!), ks.map((k) => b.get(k)!));
    }
  }
  return { samples: Math.max(dates.length - 1, 0), matrix, obs };
}

export function buildCorrelation(asOf: string, market: { isin: string; name: string }[],
                                 history: Map<string, Series>): CorrelationDto {
  const prices = new Map<string, Series>(market.map((m) => [m.isin, history.get(m.isin) ?? []]));
  return {
    stepDays: CORR_STEP_DAYS, minObs: CORR_MIN_OBS,
    lines: market.map((m) => ({ isin: m.isin, name: m.name })),
    windows: WINDOWS.map(([key, label, days]) => ({ key, label, ...corrMatrix(prices, asOf, days) })),
  };
}
