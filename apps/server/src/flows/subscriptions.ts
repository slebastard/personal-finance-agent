import type { SubscriptionsDto } from '@pfa/contracts';
import { round2, roundHalfEven } from '../common/money';

/**
 * Mirror of pfa/subscriptions.py (the oracle; parity.test.ts compares the output). Heuristic detector
 * of recurring subscriptions over the spending rows — see the Python module for the rules and why.
 */
const MIN_OCCURRENCES = 3;
const MIN_COVERAGE = 0.5;
const MIN_REGULAR_SHARE = 0.7;
const GAP_SLACK_DAYS = 4;
const AVG_MONTH_DAYS = 30.44;
const MIN_STABLE_SHARE = 0.6;
const AMOUNT_TOLERANCE = 0.1;
const YEARLY_GAP: [number, number] = [350, 380];
const ACTIVE_MONTHLY_DAYS = 45;
const ACTIVE_YEARLY_DAYS = 400;
const NEW_WITHIN_DAYS = 75;
const PRICE_CHANGE = 0.05;
const EXCLUDED_CATEGORIES = ['Taxes'];

export interface SpendRow { date: string; label: string; amount: number;
  category: string | null; subcategory: string | null }

const normalizeLabel = (l: string) => l.toLowerCase().replace(/[0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const monthIndex = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function isMonthly(gaps: number[]): boolean {
  const whole = (g: number) => {
    const k = roundHalfEven(g / AVG_MONTH_DAYS, 0);
    return k >= 1 && Math.abs(g - k * AVG_MONTH_DAYS) <= GAP_SLACK_DAYS;
  };
  return gaps.filter(whole).length / gaps.length >= MIN_REGULAR_SHARE;
}

export function detectSubscriptions(rows: SpendRow[], asOf: string): SubscriptionsDto {
  const groups = new Map<string, SpendRow[]>();
  const sorted = [...rows].sort((a, b) => cmp(a.date, b.date) || cmp(a.label, b.label) || a.amount - b.amount);
  for (const r of sorted) {
    if (r.label.toLowerCase().startsWith('vir ')) continue;
    const key = normalizeLabel(r.label);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }

  const found: SubscriptionsDto['subscriptions'] = [];
  for (const key of [...groups.keys()].sort(cmp)) {
    const txs = groups.get(key)!;
    const n = txs.length;
    if (n < 2) continue;
    const dates = txs.map((t) => t.date);
    const amounts = txs.map((t) => t.amount);
    const gaps = dates.slice(1).map((d, i) => days(dates[i]!, d));
    const gap = median(gaps);
    const months = new Set(dates.map(monthIndex));
    const span = monthIndex(dates.at(-1)!) - monthIndex(dates[0]!) + 1;
    const med = median(amounts);
    const stable = amounts.filter((a) => Math.abs(a - med) <= AMOUNT_TOLERANCE * Math.abs(med)).length / n;
    if (stable < MIN_STABLE_SHARE || med === 0) continue;
    let cadence: 'monthly' | 'yearly';
    if (gap >= YEARLY_GAP[0] && gap <= YEARLY_GAP[1]) {   // first: 365 days is also "a whole number of months"
      cadence = 'yearly';
    } else if (isMonthly(gaps)) {
      cadence = 'monthly';
      if (n < MIN_OCCURRENCES || months.size < MIN_OCCURRENCES || months.size / span < MIN_COVERAGE) continue;
    } else continue;

    const last = txs.at(-1)!;
    if (last.category !== null && EXCLUDED_CATEGORIES.includes(last.category)) continue;
    const prevMed = median(amounts.slice(0, -1));
    const changed = n >= 3 && Math.abs(last.amount - prevMed) > PRICE_CHANGE * Math.abs(prevMed);
    const sinceLast = days(last.date, asOf);
    const active = sinceLast <= (cadence === 'monthly' ? ACTIVE_MONTHLY_DAYS : ACTIVE_YEARLY_DAYS);
    found.push({
      label: last.label, category: last.category, subcategory: last.subcategory, cadence,
      amount: round2(last.amount), typicalAmount: round2(med),
      monthlyCost: round2(Math.abs(last.amount) / (cadence === 'yearly' ? 12 : 1)),
      occurrences: n, firstSeen: dates[0]!, lastSeen: last.date,
      status: active ? 'active' : 'stopped',
      isNew: days(dates[0]!, asOf) <= NEW_WITHIN_DAYS,
      previousAmount: changed ? round2(prevMed) : null,
    });
  }
  found.sort((a, b) => Number(a.status !== 'active') - Number(b.status !== 'active')
    || b.monthlyCost - a.monthlyCost || cmp(a.label, b.label));
  const act = found.filter((s) => s.status === 'active');
  return { asOf, subscriptions: found, activeCount: act.length,
           activeMonthlyCost: round2(act.reduce((s, x) => s + x.monthlyCost, 0)) };
}
