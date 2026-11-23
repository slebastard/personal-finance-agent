import type { Envelope, HoldingKind, TimeseriesDto } from '@pfa/contracts';
import { priceOn, shiftBack, type Series } from './variations';

/** Mirror of `timeseries()` in pfa/analytics.py (the oracle; parity.test.ts compares every point). */
export const TS_BASE_DATE = '2026-01-01';
const TS_START = '2024-12-01';
const TS_WEEKLY_MONTHS = 3;
const DAY_MS = 86_400_000;

/** One point per month (the 1st) since TS_START, plus one per week over the last 3 months. */
export function seriesDates(asOf: string): string[] {
  const out = new Set<string>();
  let [y, m] = TS_START.split('-').map(Number) as [number, number];
  for (;;) {
    const d = `${y}-${String(m).padStart(2, '0')}-01`;
    if (d > asOf) break;
    out.add(d);
    if (m === 12) { y += 1; m = 1; } else m += 1;
  }
  const floor = shiftBack(asOf, 'months', TS_WEEKLY_MONTHS);
  for (let ms = Date.parse(`${asOf}T00:00:00Z`); ; ms -= 7 * DAY_MS) {
    const d = new Date(ms).toISOString().slice(0, 10);
    if (d < floor) break;
    out.add(d);
  }
  return [...out].sort();
}

export interface HeldRow { isin: string | null; name: string; account_id: string; key: string;
  kind: string; value: number }
export interface LineRow extends HeldRow { as_of: string; envelope: string }

export function buildTimeseries(
  asOf: string, held: HeldRow[], lines: LineRow[], prices: Map<string, Series>,
): TimeseriesDto {
  const dates = seriesDates(asOf);
  const market: TimeseriesDto['market'] = [];
  const inMarket = new Set<string>();
  for (const r of held) {                       // held is ordered by value desc, like the oracle
    const isin = r.isin;
    if (!isin || inMarket.has(isin) || (prices.get(isin)?.length ?? 0) < 2) continue;
    inMarket.add(isin);
    const api = prices.get(isin)!;
    const atBase = priceOn(api, TS_BASE_DATE);
    const base = atBase ?? api[0]!;
    const points: [string, number][] = [];
    for (const d of dates) {
      const px = priceOn(api, d);
      if (px) points.push([d, (px[1] / base[1]) * 100]);
    }
    market.push({ isin, name: r.name, baseDateUsed: atBase ? TS_BASE_DATE : base[0], points });
  }
  market.sort((a, b) => (a.isin < b.isin ? -1 : a.isin > b.isin ? 1 : 0));

  const byLine = new Map<string, TimeseriesDto['synced'][number] & { isin: string | null }>();
  for (const r of lines) {                      // ordered by as_of: name/kind/envelope = first seen
    const k = `${r.account_id}\u0000${r.key}`;
    if (!byLine.has(k)) {
      byLine.set(k, { accountId: r.account_id, key: r.key, name: r.name, kind: r.kind as HoldingKind,
                      envelope: r.envelope as Envelope, isin: r.isin, points: [] });
    }
    byLine.get(k)!.points.push([r.as_of, r.value]);
  }
  const current = new Set(held.map((r) => `${r.account_id}\u0000${r.key}`));
  const synced = [...byLine.entries()]
    .filter(([k, e]) => current.has(k) && !(e.isin && inMarket.has(e.isin))
      && e.points.some((p) => p[1] > 0))
    .map(([, { isin: _isin, ...e }]) => e);
  synced.sort((a, b) => {
    const d = b.points.at(-1)![1] - a.points.at(-1)![1];
    if (d !== 0) return d;
    return a.accountId !== b.accountId ? (a.accountId < b.accountId ? -1 : 1)
      : a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });
  return { baseDate: TS_BASE_DATE, market, synced };
}
