/**
 * The "Synchroniser" button's endpoint, with a STAND-IN for Python.
 *
 * A real `pfa sync` calls Finary and rewrites the user's snapshots, so it must never run in a test. The server
 * is started on a throwaway root with PFA_PYTHON pointing at a tiny shell script that answers `sync`, `runs`
 * and `gaps` the way the real ones print them; a `mode` file in the root switches it between ok / fail / slow.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const PORT = 3996;
const BASE = `http://127.0.0.1:${PORT}/api/v1`;
let work = '';
let server: ChildProcess | undefined;

const STUB = `#!/bin/sh
# argv: -m pfa <command> ...
mode=$(cat "$PFA_ROOT/mode")
case "$3" in
  sync)
    [ "$mode" = slow ] && sleep 3
    if [ "$mode" = fail ]; then
      echo "  ÉCHEC : RuntimeError: no refresh token"
      echo "sync failed: RuntimeError: no refresh token" >&2
      exit 1
    fi
    echo "=== run r1 ==="
    echo "  ⚠ Banque X : synchronisation en échec (error / sca-required) — valeurs potentiellement périmées"
    echo "=== run r1 : OK ==="
    exit 0;;
  runs)
    echo '[{"run_id":"r0","kind":"lookup","status":"imported"},{"run_id":"r1","kind":"snapshot","status":"ok","as_of":"2026-11-20","total_value":121805.61,"overview_total":121805.61,"recon_gap":0.0,"oldest_sync":"2026-11-20T23:23:35Z"}]';;
  gaps)
    echo '[{"isin":"AA"},{"isin":"BB"}]';;
esac
`;

const setMode = (m: string) => writeFileSync(join(work, 'mode'), m);
const sync = (headers: Record<string, string> = { 'Content-Type': 'application/json' }) =>
  fetch(`${BASE}/data/sync`, { method: 'POST', headers, body: '{}' });

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), 'pfa-sync-test-'));
  const stub = join(work, 'fake-python.sh');
  writeFileSync(stub, STUB);
  chmodSync(stub, 0o755);
  setMode('ok');
  server = spawn('node', [resolve(__dirname, '../dist/main.js')],
    { env: { ...process.env, PFA_PORT: String(PORT), PFA_ROOT: work, PFA_PYTHON: stub }, stdio: 'ignore' });
  for (let i = 0; i < 60; i += 1) {
    try { await fetch(`${BASE}/health`); return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('le serveur ne répond pas');
}, 60_000);

afterAll(() => {
  server?.kill();
  if (work) rmSync(work, { recursive: true, force: true });
});

describe('sync endpoint', () => {
  it('refuses a foreign origin and a non-JSON request, without running anything', async () => {
    setMode('fail');                                                  // would fail loudly if it ran
    expect((await sync({ 'Content-Type': 'application/json', Origin: 'https://evil.example' })).status).toBe(403);
    expect((await sync({ 'Content-Type': 'text/plain' })).status).toBe(415);
  });

  it('runs the sync, then reports what it recorded: figures, warnings and the lookup backlog', async () => {
    setMode('ok');
    const r = await sync();
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body).toMatchObject({ runId: 'r1', asOf: '2026-11-20', totalValue: 121805.61, reconGap: 0, gapCount: 2 });
    expect(body.warnings).toHaveLength(1);
    expect(body.warnings[0]).toContain('Banque X');
  });

  it('turns a failed sync into an error the page can show', async () => {
    setMode('fail');
    const r = await sync();
    expect(r.status).toBe(502);
    const { error } = await r.json();
    expect(error.code).toBe('SYNC_FAILED');
    expect(error.message).toContain('no refresh token');
    expect(error.message).not.toMatch(/^sync failed/);
  });

  it('runs one job at a time: a second request during a sync is a 409', { timeout: 30_000 }, async () => {
    setMode('slow');
    const first = sync();
    await new Promise((r) => setTimeout(r, 800));
    const second = await sync();
    expect(second.status).toBe(409);
    expect((await second.json()).error.code).toBe('BUSY');
    expect((await first).status).toBe(200);
  });
});
