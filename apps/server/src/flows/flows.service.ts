import { Injectable } from '@nestjs/common';
import type { FlowNature, FlowsDto, SavingsCapacityDto, TransactionDto, TransactionFacetsDto,
  TransactionSearchDto } from '@pfa/contracts';
import { FLOW_NATURES } from '@pfa/contracts';
import { FlowsRepository, TxRow } from './flows.repository';
import { round2, roundHalfEven } from '../common/money';
import { detectSubscriptions } from './subscriptions';

const MS_PER_MONTH = 30.44;
const TOP_CATEGORIES = 7;            // the palette has 8 categorical hues: 7 + one folded "other"
const OTHER_CATEGORY = '(autres)';

/** Month a row is attributed to in monthly series: income follows its billing period
 *  (`period_month`, e.g. a salary paid 2026-03-03 is February's), every other nature its cash date.
 *  Window totals and reconciliation always use the cash date. Mirrors `flows._month_of`. */
const monthOf = (r: { flow: string; date: string; period_month: string | null }): string =>
  r.flow === 'income' ? (r.period_month ?? r.date.slice(0, 7)) : r.date.slice(0, 7);

/** Case- and accent-insensitive, like `flows.fold` in Python. */
const fold = (s: string) =>
  s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/\s+/).filter(Boolean).join(' ');

export interface TransactionFilter {
  q?: string; categories?: string[]; flows?: string[]; account?: string;
  reviewed?: boolean; sign?: 'in' | 'out'; sort?: 'date' | 'amount' | 'label'; dir?: 'asc' | 'desc';
}

@Injectable()
export class FlowsService {
  constructor(private readonly repo: FlowsRepository) {}

  range() { return this.repo.range(); }

  /** Whole-history detection, dated at the last transaction. */
  subscriptions() {
    const r = this.repo.range();
    return r ? detectSubscriptions(this.repo.spending(), r.to) : null;
  }

  toDto(r: TxRow): TransactionDto {
    return {
      id: r.id, date: r.date, label: r.label, account: r.account, accountId: r.account_id,
      amount: r.amount, category: r.category, subcategory: r.subcategory,
      flow: r.flow as FlowNature, ruleId: r.rule_id, note: r.note,
      srcCategory: r.src_category, srcSubcategory: r.src_subcategory,
      comment: r.comment, reviewed: !!r.reviewed, edited: !!r.edited,
    };
  }

  byId(id: string) {
    const r = this.repo.byId(id);
    return r ? this.toDto(r) : null;
  }

  facets(): TransactionFacetsDto {
    const f = this.repo.facets();
    const cats = new Map<string, { category: string; count: number;
                                   subcategories: { subcategory: string; count: number }[] }>();
    for (const r of f.cats) {
      const key = r.category ?? '';
      const c = cats.get(key) ?? { category: key, count: 0, subcategories: [] };
      c.count += r.n;
      if (r.subcategory) c.subcategories.push({ subcategory: r.subcategory, count: r.n });
      cats.set(key, c);
    }
    const categories = [...cats.values()].sort((a, b) => b.count - a.count);
    categories.forEach((c) => c.subcategories.sort((a, b) => b.count - a.count));
    return {
      categories, unreviewed: f.unreviewed,
      accounts: f.accounts.map((a) => ({ account: a.account, count: a.n })),
      natures: f.natures.map((n) => ({ flow: n.flow as FlowNature, count: n.n })),
    };
  }

  /** The review page's query: every filter is applied here (accent- and case-insensitive text search),
   *  so the client never filters or sums. Amounts are summed in cents to avoid float drift. */
  search(from: string, to: string, f: TransactionFilter, limit: number, offset: number): TransactionSearchDto {
    const q = fold(f.q ?? '');
    const terms = q.split(' ').filter(Boolean);
    const cats = f.categories ? new Set(f.categories) : null;
    const flows = f.flows ? new Set(f.flows) : null;
    let rows = this.repo.between(from, to).filter((r) => {
      if (cats && !cats.has(r.category ?? '')) return false;
      if (flows && !flows.has(r.flow)) return false;
      if (f.account && r.account !== f.account) return false;
      if (f.reviewed !== undefined && !!r.reviewed !== f.reviewed) return false;
      if (f.sign === 'in' && r.amount <= 0) return false;
      if (f.sign === 'out' && r.amount >= 0) return false;
      if (!terms.length) return true;
      const hay = fold([r.label, r.comment, r.note, r.category, r.subcategory,
                        r.amount.toFixed(2), r.amount.toFixed(2).replace('.', ',')].join(' '));
      return terms.every((t) => hay.includes(t));
    });
    const dir = f.dir === 'asc' ? 1 : -1;
    const key: Record<string, (r: TxRow) => number | string> = {
      date: (r) => r.date, amount: (r) => r.amount, label: (r) => fold(r.label),
    };
    const by = key[f.sort ?? 'date'] ?? key['date']!;
    rows = rows.sort((a, b) => {
      const x = by(a); const y = by(b);
      const c = x < y ? -1 : x > y ? 1 : 0;
      return (c * dir) || (b.date < a.date ? -1 : b.date > a.date ? 1 : 0) || (a.id < b.id ? -1 : 1);
    });
    let inflow = 0; let outflow = 0; let unreviewed = 0;
    for (const r of rows) {
      const cents = Math.round(r.amount * 100);
      if (cents > 0) inflow += cents; else outflow += cents;
      if (!r.reviewed) unreviewed += 1;
    }
    return {
      from, to, total: rows.length,
      sums: { inflow: inflow / 100, outflow: outflow / 100, net: (inflow + outflow) / 100, unreviewed },
      rows: rows.slice(offset, offset + limit).map((r) => this.toDto(r)),
    };
  }

  page(from: string, to: string, flow?: string, category?: string, limit?: number,
       offset?: number) {
    const { rows, total } = this.repo.page(from, to, flow, category, limit, offset);
    return { total, rows: rows.map((r) => this.toDto(r)) };
  }

  aggregate(from: string, to: string): FlowsDto {
    const rows = this.repo.between(from, to);

    const byNature = Object.fromEntries(
      FLOW_NATURES.map((n) => [n, { amount: 0, count: 0 }]),
    ) as FlowsDto['byNature'];

    const cats = new Map<string, { category: string; amount: number; count: number;
                                   subs: Map<string, { subcategory: string; amount: number;
                                                       count: number }> }>();
    const monthly = new Map<string, FlowsDto['monthly'][number]>();
    const spendByMonth = new Map<string, Map<string, number>>();

    for (const r of rows) {
      const n = r.flow as FlowNature;
      byNature[n].amount = round2(byNature[n].amount + r.amount);
      byNature[n].count += 1;

      // only consumption is broken down by category: a transfer to the PEA has a Bankin' category
      // ("Home / Rent", verified) that would be nonsense in a spending breakdown
      if (n === 'spending') {
        const key = r.category ?? '(sans catégorie)';
        const c = cats.get(key) ?? { category: key, amount: 0, count: 0, subs: new Map() };
        c.amount = round2(c.amount + r.amount);
        c.count += 1;
        const sk = r.subcategory ?? '(sans sous-catégorie)';
        const s = c.subs.get(sk) ?? { subcategory: sk, amount: 0, count: 0 };
        s.amount = round2(s.amount + r.amount);
        s.count += 1;
        c.subs.set(sk, s);
        cats.set(key, c);
        const cm = spendByMonth.get(r.date.slice(0, 7)) ?? new Map<string, number>();
        cm.set(key, round2((cm.get(key) ?? 0) + r.amount));
        spendByMonth.set(r.date.slice(0, 7), cm);
      }

      const mk = monthOf(r);
      const m = monthly.get(mk) ?? { month: mk, income: 0, spending: 0, refund: 0,
                                     internal: 0, provisional: 0, gift: 0, unclassified: 0, net: 0 };
      m[n] = round2(m[n] + r.amount);
      monthly.set(mk, m);
    }

    for (const m of monthly.values()) m.net = round2(m.income + m.spending + m.refund);

    const byCategory = [...cats.values()]
      .sort((a, b) => a.amount - b.amount)
      .map(({ subs, ...c }) => ({
        ...c,
        subcategories: [...subs.values()].sort((a, b) => a.amount - b.amount),
      }));

    const income = byNature.income.amount;
    const net = round2(income + byNature.spending.amount + byNature.refund.amount);

    const div = Math.max(this.monthsBetween(from, to), 1);
    const perMonth: FlowsDto['perMonth'] = {
      months: round2(div),
      byNature: Object.fromEntries(FLOW_NATURES.map((n) => [n, {
        amount: round2(byNature[n].amount / div), count: roundHalfEven(byNature[n].count / div, 1) }]),
      ) as FlowsDto['byNature'],
      net: round2(net / div),
    };

    return {
      from, to,
      months: round2(this.monthsBetween(from, to)),
      perMonth,
      byNature, byCategory,
      monthly: [...monthly.values()].sort((a, b) => a.month.localeCompare(b.month)),
      monthlyByCategory: this.stackByMonth(spendByMonth, byCategory, [...monthly.keys()].sort()),
      net,
      savingsRate: income ? roundHalfEven(net / income, 4) : null,
      quality: this.quality(rows, from, to),
    };
  }

  /** Mirror of `flows._stack_by_month`: biggest categories kept, the rest folded into `(autres)`. */
  private stackByMonth(perMonth: Map<string, Map<string, number>>,
                       byCategory: { category: string; amount: number }[], months: string[],
  ): FlowsDto['monthlyByCategory'] {
    const order = [...byCategory].sort((a, b) =>
      a.amount !== b.amount ? a.amount - b.amount : (a.category < b.category ? -1 : 1))
      .map((c) => c.category);
    const keep = order.slice(0, TOP_CATEGORIES);
    const folded = new Set(order.slice(TOP_CATEGORIES));
    const rows = months.map((month) => {
      const amounts: Record<string, number> = {};
      for (const [c, v] of perMonth.get(month) ?? []) {
        const k = folded.has(c) ? OTHER_CATEGORY : c;
        amounts[k] = round2((amounts[k] ?? 0) + v);
      }
      return { month, amounts };
    });
    return { categories: folded.size ? [...keep, OTHER_CATEGORY] : keep, rows };
  }

  private monthsBetween(from: string, to: string): number {
    const d = (Date.parse(to) - Date.parse(from)) / 86_400_000;
    return Math.max(d / MS_PER_MONTH, 1 / MS_PER_MONTH);
  }

  private quality(rows: TxRow[], from: string, to: string): FlowsDto['quality'] {
    const totalAbs = rows.reduce((s, r) => s + Math.abs(r.amount), 0) || 1;
    const unc = rows.filter((r) => r.flow === 'unclassified');

    // Σ flows must equal Δ balance. This validates COMPLETENESS (a truncated export, a missing
    // month) — not the classification, since reclassifying a row does not change the sum.
    let gap: number | null = null;
    const accounts = [...new Set(rows.map((r) => r.account_id).filter(Boolean))] as string[];
    const gaps: number[] = [];
    for (const acc of accounts) {
      const b = this.repo.balanceBounds(acc, from, to);
      if (!b) continue;
      const flux = rows
        .filter((r) => r.account_id === acc && r.date > b.from && r.date <= b.to)
        .reduce((s, r) => s + r.amount, 0);
      gaps.push(flux - (b.end - b.start));
    }
    if (gaps.length) gap = round2(gaps.reduce((a, b) => a + b, 0));

    // A month-end salary legitimately slips into the first days of the next month (observed:
    // 2025-12-01, 2026-03-03, 2026-05-04). Only TWO CONSECUTIVE low months are a real anomaly.
    const perMonth = new Map<string, number>();
    for (const r of rows) {
      if (r.flow !== 'income') continue;
      const k = monthOf(r);
      perMonth.set(k, (perMonth.get(k) ?? 0) + r.amount);
    }
    const months = [...perMonth.keys()].sort();
    const values = [...perMonth.values()].sort((a, b) => a - b);
    const median = values.length ? values[Math.floor(values.length / 2)]! : 0;
    const low = new Set(months.filter((m) => median && perMonth.get(m)! < 0.25 * median));
    const suspicious = months.filter(
      (m, i) => low.has(m) && i + 1 < months.length && i > 0 && low.has(months[i - 1]!));

    return {
      reconciliationGap: gap,
      unclassifiedAmountPct: roundHalfEven(
        unc.reduce((s, r) => s + Math.abs(r.amount), 0) / totalAbs, 4),
      unclassifiedCount: unc.length,
      monthsWithSuspiciousIncome: suspicious,
    };
  }

  savingsCapacity(): SavingsCapacityDto | null {
    const range = this.repo.range();
    if (!range) return null;
    // a 12-month trailing window, ending at the last COMPLETE month: a part-month would drag the
    // average down for no reason
    const end = new Date(`${range.to}T00:00:00Z`);
    const lastFull = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 0));
    const start = new Date(Date.UTC(lastFull.getUTCFullYear() - 1, lastFull.getUTCMonth() + 1, 1));
    const from = start.toISOString().slice(0, 10) < range.from
      ? range.from : start.toISOString().slice(0, 10);
    const to = lastFull.toISOString().slice(0, 10);

    const a = this.aggregate(from, to);
    const caveats: string[] = [];
    if (a.quality.unclassifiedAmountPct > 0.02) {
      caveats.push(`${(a.quality.unclassifiedAmountPct * 100).toFixed(1)} % du montant n'est pas `
        + 'classé : la capacité est approximative tant que ces lignes ne sont pas arbitrées.');
    }
    if (a.quality.monthsWithSuspiciousIncome.length) {
      caveats.push('Mois à revenu suspect : '
        + a.quality.monthsWithSuspiciousIncome.join(', ') + ' — classification probablement fausse.');
    }
    if (a.quality.reconciliationGap === null) {
      caveats.push('Réconciliation impossible : la fenêtre n\'est pas bornée par deux snapshots.');
    }
    return {
      from, to, months: a.months,
      monthlyIncome: round2(a.byNature.income.amount / a.months),
      monthlySpending: round2(a.byNature.spending.amount / a.months),
      monthlyNet: round2(a.net / a.months),
      savingsRate: a.savingsRate,
      caveats,
    };
  }
}
