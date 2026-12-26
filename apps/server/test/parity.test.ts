/**
 * Parity between the TypeScript read path and the Python oracle.
 *
 * This is the counterpart to accepting a duplicated implementation: `pfa/analytics.py` and
 * `pfa/flows.py` remain the reference, and any divergence in the server fails here rather than
 * silently reaching the dashboard.
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Exercised over real HTTP rather than by importing the services: it tests the surface the client
// actually consumes, and sidesteps bundling a Node built-in (node:sqlite) into the test runner.
const ROOT = resolve(__dirname, '../../..');
const DB = resolve(ROOT, 'data/finance.db');
const PORT = 3999;
const BASE = `http://127.0.0.1:${PORT}/api/v1`;
let server: ChildProcess | undefined;

const EUR_TOLERANCE = 0.01;      // one cent
const FRACTION_TOLERANCE = 1e-6;

const py = (...args: string[]) =>
  JSON.parse(execFileSync('python3', ['-m', 'pfa', ...args],
    { cwd: ROOT, encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 }));

const ts = async <T>(path: string): Promise<T> => {
  const r = await fetch(`${BASE}${path}`);
  if (!r.ok) throw new Error(`${path} -> HTTP ${r.status}`);
  return r.json() as Promise<T>;
};

const hasDb = existsSync(DB);

beforeAll(async () => {
  if (!hasDb) return;
  server = spawn('node', [resolve(__dirname, '../dist/main.js')],
    { env: { ...process.env, PFA_PORT: String(PORT) }, stdio: 'ignore' });
  for (let i = 0; i < 60; i += 1) {
    try {
      if ((await fetch(`${BASE}/health`)).ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('le serveur ne répond pas');
});

afterAll(() => { server?.kill(); });

describe.skipIf(!hasDb)('flows parity', () => {
  const expected = hasDb ? py('flows', '--json') : null;
  const get = () => ts<any>(`/flows?from=${expected.from}&to=${expected.to}`);

  it('agrees on the detected subscriptions, one by one', async () => {
    const got = await ts<any>('/flows/subscriptions');
    const want = py('subscriptions', '--json');
    expect(got.asOf).toBe(want.as_of);
    expect(got.activeCount).toBe(want.active_count);
    expect(Math.abs(got.activeMonthlyCost - want.active_monthly_cost)).toBeLessThanOrEqual(EUR_TOLERANCE);
    expect(got.subscriptions.map((s: any) => [s.label, s.status, s.cadence, s.occurrences, s.firstSeen, s.lastSeen,
                                              s.isNew, s.previousAmount, s.amount, s.monthlyCost]))
      .toEqual(want.subscriptions.map((s: any) => [s.label, s.status, s.cadence, s.occurrences, s.first_seen,
                                                   s.last_seen, s.is_new, s.previous_amount, s.amount, s.monthly_cost]));
  });

  it('agrees on the monthly averages', async () => {
    const got = (await get()).perMonth;
    const want = expected.per_month;
    expect(got.months).toBeCloseTo(want.months, 2);
    expect(Math.abs(got.net - want.net)).toBeLessThanOrEqual(EUR_TOLERANCE);
    for (const [n, v] of Object.entries<any>(want.by_nature)) {
      expect(Math.abs(got.byNature[n as keyof typeof got.byNature].amount - v.amount)).toBeLessThanOrEqual(EUR_TOLERANCE);
      expect(Math.abs(got.byNature[n as keyof typeof got.byNature].count - v.count)).toBeLessThanOrEqual(0.1 + 1e-9);
    }
  });

  it('agrees on spending per month and category (stacked chart)', async () => {
    const got = (await get()).monthlyByCategory;
    const want = expected.monthly_by_category;
    expect(got.categories).toEqual(want.categories);
    expect(got.rows.map((r: any) => r.month)).toEqual(want.rows.map((r: any) => r.month));
    got.rows.forEach((r: any, i: number) => {
      expect(Object.keys(r.amounts).sort()).toEqual(Object.keys(want.rows[i].amounts).sort());
      for (const [c, v] of Object.entries<number>(r.amounts)) {
        expect(Math.abs(v - want.rows[i].amounts[c])).toBeLessThanOrEqual(EUR_TOLERANCE);
      }
    });
  });

  it('agrees on every flow nature, to the cent', async () => {
    const got = await get();
    for (const [nature, v] of Object.entries<any>(expected.by_nature)) {
      expect(got.byNature[nature as keyof typeof got.byNature].amount)
        .toBeCloseTo(v.amount, 2);
      expect(got.byNature[nature as keyof typeof got.byNature].count).toBe(v.count);
    }
  });

  it('agrees on the net and the savings rate', async () => {
    const got = await get();
    expect(Math.abs(got.net - expected.net)).toBeLessThanOrEqual(EUR_TOLERANCE);
    if (expected.savings_rate !== null) {
      expect(Math.abs(got.savingsRate! - expected.savings_rate))
        .toBeLessThanOrEqual(FRACTION_TOLERANCE);
    }
  });

  it('agrees on the reconciliation gap — the completeness check', async () => {
    const got = await get();
    expect(got.quality.reconciliationGap).toBe(expected.quality.reconciliation_gap);
  });

  it('agrees on the category and monthly breakdowns', async () => {
    const got = await get();
    expect(got.byCategory.length).toBe(expected.by_category.length);
    expect(got.monthly.length).toBe(expected.monthly.length);
    const byName = new Map(got.byCategory.map((c) => [c.category, c.amount]));
    for (const c of expected.by_category) {
      expect(byName.get(c.category)).toBeCloseTo(c.amount, 2);
    }
  });

  it('agrees on suspicious-income months', async () => {
    const got = await get();
    expect(got.quality.monthsWithSuspiciousIncome)
      .toEqual(expected.quality.months_with_suspicious_income);
  });
});

describe.skipIf(!hasDb)('report parity', () => {
  const expected = hasDb ? py('report', '--json') : null;
  const get = () => ts<any>('/report');

  it('agrees on the total and the delta', async () => {
    const got = await get();
    expect(Math.abs(got.totalValue - expected.total_value)).toBeLessThanOrEqual(EUR_TOLERANCE);
    expect(got.asOf).toBe(expected.as_of);
    expect(got.previousAsOf).toBe(expected.previous_as_of);
    if (expected.change_vs_previous !== null) {
      expect(Math.abs(got.changeVsPrevious! - expected.change_vs_previous))
        .toBeLessThanOrEqual(EUR_TOLERANCE);
    }
  });

  it('agrees on the look-through exposure, dimension by dimension', async () => {
    const got = await get();
    const pairs: [any[], any[]][] = [
      [got.exposure.assetClass, expected.exposure.asset_class],
      [got.exposure.region, expected.exposure.region],
      [got.exposure.sector, expected.exposure.sector],
      [got.exposure.country, expected.exposure.country],
      [got.exposure.countryAll, expected.exposure.country_all],
    ];
    for (const [ours, theirs] of pairs) {
      const mine = new Map(ours.map((r) => [r.bucket, r]));
      expect(ours.length).toBe(theirs.length);
      for (const r of theirs) {
        const m = mine.get(r.bucket);
        expect(m, `bucket ${r.bucket} manquant`).toBeDefined();
        expect(Math.abs(m!.value - r.value)).toBeLessThanOrEqual(EUR_TOLERANCE);
        expect(Math.abs(m!.pct - r.pct)).toBeLessThanOrEqual(FRACTION_TOLERANCE);
      }
    }
    expect(got.exposure.regionOfCountry).toEqual(expected.exposure.region_of_country);
    expect(Math.abs(got.exposure.equityValue - expected.exposure.equity_value))
      .toBeLessThanOrEqual(EUR_TOLERANCE);
  });

  it('agrees on fees and concentration', async () => {
    const got = await get();
    expect(Math.abs(got.fees.fundFeesEurPerYear - expected.fees.fund_fees_eur_per_year))
      .toBeLessThanOrEqual(EUR_TOLERANCE);
    expect(Math.abs(got.fees.weightedTerOnCovered - expected.fees.weighted_ter_on_covered))
      .toBeLessThanOrEqual(FRACTION_TOLERANCE);
    expect(got.concentration.nPositions).toBe(expected.concentration.n_positions);
    expect(Math.abs(got.concentration.top5Pct - expected.concentration.top5_pct))
      .toBeLessThanOrEqual(FRACTION_TOLERANCE);
  });

  it('agrees on every line variation (L7D / LM / L3M / LY), value and source', async () => {
    const got = await get();
    const mine = new Map(got.positions.map((p: any) => [`${p.accountId}|${p.key}`, p]));
    expect(got.positions.length).toBe(expected.positions.length);
    for (const e of expected.positions) {
      const g: any = mine.get(`${e.account_id}|${e.key}`);
      expect(g, `ligne ${e.name} manquante`).toBeDefined();
      for (const h of ['l7d', 'lm', 'l3m', 'ly']) {
        const want = e.variations?.[h] ?? null;
        const have = g.variations?.[h] ?? null;
        if (want === null) { expect(have, `${e.name} ${h}`).toBeNull(); continue; }
        expect(have, `${e.name} ${h}`).not.toBeNull();
        expect(have.source).toBe(want.source);
        expect(have.points).toEqual(want.points);
        expect(Math.abs(have.pct - want.pct)).toBeLessThanOrEqual(FRACTION_TOLERANCE);
      }
    }
  });

  it('agrees on the Patrimoine time series: market index lines and per-sync lines', async () => {
    const got = (await get()).timeseries;
    const want = expected.timeseries;
    expect(got.baseDate).toBe(want.base_date);
    const pointsMatch = (a: [string, number][], b: [string, number][], tol: number) => {
      expect(a.map((p) => p[0])).toEqual(b.map((p) => p[0]));
      a.forEach((p, i) => expect(Math.abs(p[1] - b[i]![1])).toBeLessThanOrEqual(tol));
    };
    expect(got.market.map((m: any) => m.isin)).toEqual(want.market.map((m: any) => m.isin));
    got.market.forEach((m: any, i: number) => {
      expect(m.baseDateUsed).toBe(want.market[i].base_date_used);
      pointsMatch(m.points, want.market[i].points, 1e-6);
    });
    expect(got.synced.map((s: any) => [s.accountId, s.key]))
      .toEqual(want.synced.map((s: any) => [s.account_id, s.key]));
    got.synced.forEach((s: any, i: number) => pointsMatch(s.points, want.synced[i].points, EUR_TOLERANCE));
  });

  it('agrees on the correlation matrix, cell by cell', async () => {
    const got = (await get()).correlation;
    const want = expected.correlation;
    expect(got.lines.map((l: any) => l.isin)).toEqual(want.lines.map((l: any) => l.isin));
    expect(got.windows.map((w: any) => w.key)).toEqual(want.windows.map((w: any) => w.key));
    got.windows.forEach((w: any, k: number) => {
      const o = want.windows[k];
      expect(w.samples).toBe(o.samples);
      expect(w.obs).toEqual(o.obs);
      w.matrix.forEach((row: (number | null)[], i: number) => row.forEach((v, j) => {
        const e = o.matrix[i][j];
        if (e === null) expect(v).toBeNull();
        else expect(Math.abs((v as number) - e)).toBeLessThanOrEqual(1e-9);
      }));
    });
  });

  it('agrees that a closed account left the perimeter', async () => {
    const got = await get();
    expect(got.perimeterChanges.gone.map((g) => g.id).sort())
      .toEqual(expected.perimeter_changes.gone.map((g: any) => g.id).sort());
  });

  it('agrees on receivables, which sit beside the Finary total and never in it', async () => {
    const got = await get();
    const r = expected.receivables;
    expect(got.receivables.items.map((i) => [i.id, i.paid, i.expectedRefund, i.expectedRetention]))
      .toEqual(r.items.map((i: any) => [i.id, i.paid, i.expected_refund, i.expected_retention]));
    expect(got.receivables.totalExpectedRefund).toBe(r.total_expected_refund);
    expect(got.receivables.totalWithReceivables).toBe(r.total_with_receivables);
    expect(got.totalValue).toBe(expected.total_value);          // untouched by the receivable
  });
});

describe.skipIf(!hasDb)('instrument page parity', () => {
  const held: string[] = hasDb
    ? [...new Set<string>(py('report', '--json').positions
        .filter((p: any) => p.isin).map((p: any) => p.isin))]
    : [];

  const near = (a: number | null, b: number | null, tol: number) => {
    if (a === null || b === null) { expect(a).toBe(b); return; }
    expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);
  };
  const rowsMatch = (got: any[], exp: any[]) => {
    expect(got.map((r) => r.bucket)).toEqual(exp.map((r) => r.bucket));
    got.forEach((r, i) => {
      near(r.eur, exp[i].eur, EUR_TOLERANCE);
      near(r.weight, exp[i].weight, FRACTION_TOLERANCE);
    });
  };

  it('has at least one held ISIN to compare', () => { expect(held.length).toBeGreaterThan(0); });

  it('agrees with Python on position, composition and history for every held ISIN',
     { timeout: 120_000 }, async () => {
    for (const isin of held) {
      const exp = py('instrument', isin, '--json');
      const got = await ts<any>(`/instruments/${isin}`);
      near(got.position.value, exp.position.value, EUR_TOLERANCE);
      near(got.position.pnl, exp.position.pnl, EUR_TOLERANCE);
      near(got.position.feeEurPerYear, exp.position.fee_eur_per_year, EUR_TOLERANCE);
      near(got.position.weight, exp.position.weight, FRACTION_TOLERANCE);
      near(got.composition.equityValue, exp.composition.equity_value, EUR_TOLERANCE);
      rowsMatch(got.composition.assetClass, exp.composition.asset_class);
      rowsMatch(got.composition.country, exp.composition.country);
      rowsMatch(got.composition.region, exp.composition.region);
      rowsMatch(got.composition.sector, exp.composition.sector);
      expect(got.history.map((h: any) => h.asOf)).toEqual(exp.history.map((h: any) => h.as_of));
      got.history.forEach((h: any, i: number) => near(h.value, exp.history[i].value, EUR_TOLERANCE));
      expect(got.priceSeries.map((x: any) => x[0])).toEqual(exp.price_series.map((x: any) => x[0]));
      got.priceSeries.forEach((x: any, i: number) => near(x[1], exp.price_series[i][1], FRACTION_TOLERANCE));
      expect(got.performance).toEqual(exp.performance);
      expect(got.sources.map((x: any) => x.url)).toEqual(exp.sources.map((x: any) => x.url));
      expect(got.peaEligible).toBe(exp.pea_eligible);
    }
  });

  it('answers 404 for an ISIN I do not hold', async () => {
    const r = await fetch(`${BASE}/instruments/XX0000000000`);
    expect(r.status).toBe(404);
  });
});

describe.skipIf(!hasDb)('data centre', () => {
  it('agrees on every snapshot row (table of the snapshots on hand)', async () => {
    const got = await ts<any[]>('/data/snapshots');
    const want = py('snapshots', '--json');
    expect(got.map((r) => r.asOf)).toEqual(want.map((r: any) => r.as_of));
    got.forEach((r, i) => {
      const w = want[i];
      expect(Math.abs(r.totalValue - w.total_value)).toBeLessThanOrEqual(EUR_TOLERANCE);
      expect([r.accounts, r.holdings, r.source, r.runStatus, r.transport, r.syncedAt, r.oldestSync, r.rawArchived])
        .toEqual([w.accounts, w.holdings, w.source, w.run_status, w.transport, w.synced_at, w.oldest_sync,
                  w.raw_archived]);
      if (w.recon_gap === null) expect(r.reconGap).toBeNull();
      else expect(Math.abs(r.reconGap - w.recon_gap)).toBeLessThanOrEqual(EUR_TOLERANCE);
    });
  });

  const PASSWORD = 'correct horse battery';
  const post = (body: unknown, headers: Record<string, string> = { 'Content-Type': 'application/json' }) =>
    fetch(`${BASE}/data/export`, { method: 'POST', headers, body: JSON.stringify(body) });

  it('refuses a weak password, a foreign origin and a non-JSON request', async () => {
    expect((await post({ password: 'short' })).status).toBe(400);
    expect((await post({ password: PASSWORD }, { 'Content-Type': 'application/json', Origin: 'https://evil.example' }))
      .status).toBe(403);
    expect((await post({ password: PASSWORD }, { 'Content-Type': 'text/plain' })).status).toBe(415);
    expect((await post({ password: 'line\nbreak-password' })).status).toBe(400);
  });

  it('serves an encrypted archive that only the password opens', { timeout: 120_000 }, async () => {
    const res = await post({ password: PASSWORD, includeRaw: false });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toMatch(/pfa-export-\d{8}-\d{6}\.zip\.enc/);
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.subarray(0, 8).toString('latin1')).toBe('PFAENC1\n');
    expect(bytes.includes(Buffer.from('manifest.json'))).toBe(false);        // nothing readable in clear

    const dir = mkdtempSync(join(tmpdir(), 'pfa-export-test-'));
    try {
      const file = join(dir, 'a.zip.enc');
      writeFileSync(file, bytes);
      const run = (pw: string) => spawnSync('python3', ['-m', 'pfa', 'import-data', file, '--dry-run', '--password-stdin'],
        { cwd: ROOT, input: `${pw}\n`, encoding: 'utf-8' });
      const ok = run(PASSWORD);
      expect(ok.status, ok.stderr).toBe(0);
      expect(ok.stdout).toContain('--dry-run');
      const bad = run('not the password');
      expect(bad.status).toBe(2);
      expect(bad.stderr).toMatch(/incorrect/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
