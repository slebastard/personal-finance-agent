/**
 * Import of an encrypted export through the web API, end to end, on a THROWAWAY tree (PFA_ROOT).
 *
 * The archive is exported from the real data with the CLI (read-only for the real tree), then uploaded to
 * a second server whose data root is an empty temp folder: that server must refuse what is not an
 * encrypted export, ask for the right password, report conflicts, write the files and rebuild the
 * database — without ever touching the real data.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const REPO = resolve(__dirname, '../../..');
const hasData = existsSync(resolve(REPO, 'data/finance.db'));
const PORT = 3997;
const BASE = `http://127.0.0.1:${PORT}/api/v1`;
const PASSWORD = 'correct horse battery';

let work = '';
let root = '';
let archive: Buffer;
let server: ChildProcess | undefined;

/** `uint16 N | password | archive` — the framing the endpoint expects. */
const frame = (password: string, bytes: Buffer) => {
  const pw = Buffer.from(password, 'utf-8');
  const head = Buffer.alloc(2);
  head.writeUInt16BE(pw.length);
  return Buffer.concat([head, pw, bytes]);
};
const upload = (password: string, bytes: Buffer, query = '', headers: Record<string, string> = {}) =>
  fetch(`${BASE}/data/import${query}`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream', ...headers },
    body: frame(password, bytes),
  });
const uploadDirs = () => readdirSync(tmpdir()).filter((n) => n.startsWith('pfa-upload-')).length;

beforeAll(async () => {
  if (!hasData) return;
  work = mkdtempSync(join(tmpdir(), 'pfa-import-test-'));
  root = join(work, 'tree');
  cpSync(join(REPO, 'reference'), join(root, 'reference'), { recursive: true });
  const file = join(work, 'export.zip.enc');
  execFileSync('python3', ['-m', 'pfa', 'export-data', '--password-stdin', '--no-raw', '-o', file],
    { cwd: REPO, input: `${PASSWORD}\n`, stdio: ['pipe', 'pipe', 'pipe'] });
  archive = readFileSync(file);
  server = spawn('node', [resolve(__dirname, '../dist/main.js')],
    { env: { ...process.env, PFA_PORT: String(PORT), PFA_ROOT: root }, stdio: 'ignore' });
  for (let i = 0; i < 60; i += 1) {
    // an empty tree has no database yet, so /health answers 503: any HTTP answer means the server is up
    try { await fetch(`${BASE}/health`); return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('le serveur ne répond pas');
}, 120_000);

afterAll(() => {
  server?.kill();
  if (work) rmSync(work, { recursive: true, force: true });
});

describe.skipIf(!hasData)('import of an encrypted export (web API)', () => {
  it('refuses what is not an encrypted export, before asking anything of the password', async () => {
    const plainZip = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(64)]);
    const r = await upload(PASSWORD, plainZip);
    expect(r.status).toBe(400);
    expect((await r.json()).error.code).toBe('NOT_ENCRYPTED');
    expect(existsSync(join(root, 'data'))).toBe(false);                       // nothing written
  });

  it('refuses a wrong password, a weak one, a foreign origin and a non-binary request', async () => {
    const wrong = await upload('not the password!', archive);
    expect(wrong.status).toBe(400);
    expect((await wrong.json()).error.message).toMatch(/incorrect/);
    expect((await upload('short', archive)).status).toBe(400);
    expect((await upload(PASSWORD, archive, '', { Origin: 'https://evil.example' })).status).toBe(403);
    const json = await fetch(`${BASE}/data/import`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(json.status).toBe(415);
    expect(existsSync(join(root, 'data'))).toBe(false);
  });

  it('decrypts, writes the files and rebuilds the database; then reports conflicts and can replace', { timeout: 600_000 }, async () => {
    const before = uploadDirs();
    const ok = await upload(PASSWORD, archive);
    expect(ok.status).toBe(200);
    const res = await ok.json();
    expect(res.new).toBeGreaterThan(0);
    expect([res.replaced, res.identical, res.backup]).toEqual([0, 0, null]);
    expect(existsSync(join(root, 'data/finance.db'))).toBe(true);

    // the imported tree serves the same snapshots as the Python oracle reads from it
    const got: any[] = await (await fetch(`${BASE}/data/snapshots`)).json();
    const want = JSON.parse(execFileSync('python3', ['-m', 'pfa', 'snapshots', '--json'],
      { cwd: REPO, encoding: 'utf-8', env: { ...process.env, PFA_ROOT: root } }));
    expect(got.map((s) => s.asOf)).toEqual(want.map((s: any) => s.as_of));
    expect(got.length).toBeGreaterThan(0);

    // a local edit now differs from the archive: refused unless the user asks to replace it
    const edited = join(root, 'profile/targets.json');
    writeFileSync(edited, '{"edited": true}');
    const conflict = await upload(PASSWORD, archive);
    expect(conflict.status).toBe(409);
    const body = await conflict.json();
    expect(body.error.code).toBe('IMPORT_CONFLICT');
    expect(body.error.details.conflicts).toBe(1);
    expect(readFileSync(edited, 'utf-8')).toBe('{"edited": true}');            // untouched

    const forced = await upload(PASSWORD, archive, '?overwrite=1');
    expect(forced.status).toBe(200);
    const f = await forced.json();
    expect([f.replaced, typeof f.backup]).toEqual([1, 'string']);
    expect(readFileSync(edited, 'utf-8')).not.toBe('{"edited": true}');

    expect(uploadDirs()).toBe(before);                                        // the uploaded copy is always removed
  });
});
