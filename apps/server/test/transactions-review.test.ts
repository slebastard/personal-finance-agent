/**
 * The transaction review API on a THROWAWAY copy of the data (PFA_ROOT): search/filter/sort are read
 * from the copied database, and an edit goes through `pfa tx-edit` — Python's write path — without
 * ever touching the real files.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const REPO = resolve(__dirname, '../../..');
const hasData = existsSync(resolve(REPO, 'data/finance.db'))
  && existsSync(resolve(REPO, 'data/transactions.jsonl'));
const PORT = 3996;
const BASE = `http://127.0.0.1:${PORT}/api/v1`;
let work = '';
let server: ChildProcess | undefined;

const get = async (path: string) => (await fetch(`${BASE}${path}`)).json() as Promise<any>;
const patch = (id: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${BASE}/flows/transactions/${id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body) });

beforeAll(async () => {
  if (!hasData) return;
  work = mkdtempSync(join(tmpdir(), 'pfa-review-test-'));
  mkdirSync(join(work, 'data'), { recursive: true });
  mkdirSync(join(work, 'profile'), { recursive: true });
  cpSync(join(REPO, 'reference'), join(work, 'reference'), { recursive: true });
  for (const f of ['data/finance.db', 'data/transactions.jsonl']) copyFileSync(join(REPO, f), join(work, f));
  if (existsSync(join(REPO, 'profile/flow_rules.json'))) {
    copyFileSync(join(REPO, 'profile/flow_rules.json'), join(work, 'profile/flow_rules.json'));
  }
  server = spawn('node', [resolve(__dirname, '../dist/main.js')],
    { env: { ...process.env, PFA_PORT: String(PORT), PFA_ROOT: work }, stdio: 'ignore' });
  for (let i = 0; i < 60; i += 1) {
    try { if ((await fetch(`${BASE}/health`)).ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('le serveur ne répond pas');
}, 60_000);

afterAll(() => {
  server?.kill();
  if (work) rmSync(work, { recursive: true, force: true });
});

describe.skipIf(!hasData)('transaction review API', () => {
  it('returns the most recent first by default and pages', async () => {
    const r = await get('/flows/transactions/search?limit=20');
    expect(r.rows).toHaveLength(20);
    const dates: string[] = r.rows.map((t: any) => t.date);
    expect([...dates].sort().reverse()).toEqual(dates);
    expect(r.total).toBeGreaterThan(20);
    const p2 = await get('/flows/transactions/search?limit=20&offset=20');
    expect(p2.rows[0].id).not.toBe(r.rows[0].id);
  });

  it('sorts by amount and filters by sign, nature and text (accent-insensitive)', async () => {
    const out = await get('/flows/transactions/search?sort=amount&dir=asc&sign=out&limit=5');
    const amounts: number[] = out.rows.map((t: any) => t.amount);
    expect(amounts.every((a) => a < 0)).toBe(true);
    expect([...amounts].sort((a, b) => a - b)).toEqual(amounts);

    const one = out.rows[0];
    const word = one.label.split(/\s+/).find((w: string) => w.length > 3) ?? one.label;
    const hit = await get(`/flows/transactions/search?q=${encodeURIComponent(word.toUpperCase())}&limit=500`);
    expect(hit.rows.some((t: any) => t.id === one.id)).toBe(true);

    const gifts = await get('/flows/transactions/search?flow=gift');
    expect(gifts.rows.every((t: any) => t.flow === 'gift')).toBe(true);
    expect((await fetch(`${BASE}/flows/transactions/search?flow=nope`)).status).toBe(400);
  });

  it('sums over every matching row, in cents', async () => {
    const r = await get('/flows/transactions/search?limit=1');
    expect(Math.round((r.sums.inflow + r.sums.outflow) * 100)).toBe(Math.round(r.sums.net * 100));
  });

  it('serves facets', async () => {
    const f = await get('/flows/transactions/facets');
    expect(f.categories.length).toBeGreaterThan(0);
    expect(f.accounts.length).toBeGreaterThan(0);
  });

  it('refuses a foreign origin, unknown fields and unknown ids', async () => {
    const id = (await get('/flows/transactions/search?limit=1')).rows[0].id;
    expect((await patch(id, { reviewed: true }, { Origin: 'https://evil.example' })).status).toBe(403);
    expect((await patch(id, { bogus: 1 })).status).toBe(400);
    expect((await patch(id, { flow: 'nonsense' })).status).toBe(400);
    expect((await patch('0'.repeat(32), { reviewed: true })).status).toBe(404);
  });

  it('comments, reclassifies and ticks a transaction, persists it, and can undo it', async () => {
    const before = (await get('/flows/transactions/search?limit=1')).rows[0];
    const ok = await patch(before.id, { comment: 'à vérifier', flow: 'gift', reviewed: true });
    expect(ok.status).toBe(200);
    const row = await ok.json();
    expect([row.comment, row.flow, row.ruleId, row.reviewed]).toEqual(['à vérifier', 'gift', 'manual', true]);

    const edits = JSON.parse(readFileSync(join(work, 'data/transaction_edits.json'), 'utf-8'));
    expect(edits[before.id].comment).toBe('à vérifier');
    const jsonl = readFileSync(join(work, 'data/transactions.jsonl'), 'utf-8');
    expect(jsonl).toContain('"flow": "gift"');

    const undo = await (await patch(before.id, { comment: null, flow: null, reviewed: false })).json();
    expect([undo.comment, undo.flow, undo.reviewed]).toEqual([null, before.flow, false]);
    expect(JSON.parse(readFileSync(join(work, 'data/transaction_edits.json'), 'utf-8'))[before.id]).toBeUndefined();
  });
});
