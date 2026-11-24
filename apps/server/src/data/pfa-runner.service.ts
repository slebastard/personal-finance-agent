import { Injectable } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { config } from '../config/config';
import { DomainError } from '../common/http-error.filter';

const TIMEOUT_MS = 10 * 60_000;
const MAX_STDERR = 8 * 1024;

export interface PfaResult { code: number; stdout: Buffer; stderr: string }

/**
 * Runs the Python oracle (`python3 -m pfa …`) for the operations that WRITE or move the user's data
 * (export, import). Python keeps the write path and the formats; the server only relays.
 *
 * One job at a time: an export refreshes data/transactions.jsonl and an import rewrites files and
 * rebuilds the database, so they must never overlap.
 *
 * Secrets go on the child's STDIN only — never argv (visible in `ps`), never the environment, never a log line.
 */
@Injectable()
export class PfaRunner {
  private busy = false;

  async run(args: string[], stdin: string): Promise<PfaResult> {
    if (this.busy) throw new DomainError('BUSY', 'une opération sur les données est déjà en cours', 409);
    this.busy = true;
    try {
      return await this.spawnPfa(args, stdin);
    } finally {
      this.busy = false;
    }
  }

  private spawnPfa(args: string[], stdin: string): Promise<PfaResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(config.python, ['-m', 'pfa', ...args], {
        cwd: config.codeRoot,
        env: { ...process.env, PFA_ROOT: config.root, PYTHONPATH: config.codeRoot },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const out: Buffer[] = [];
      let err = '';
      const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS);
      child.stdout.on('data', (c: Buffer) => out.push(c));
      child.stderr.on('data', (c: Buffer) => { if (err.length < MAX_STDERR) err += c.toString('utf-8'); });
      child.on('error', (e) => {
        clearTimeout(timer);
        reject(new DomainError('PFA_FAILED', `impossible de lancer ${config.python} : ${e.message}`, 500));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code: code ?? -1, stdout: Buffer.concat(out), stderr: err });
      });
      child.stdin.on('error', () => { /* the child exited early: its exit code tells why */ });
      child.stdin.end(stdin);
    });
  }
}

export const lastLine = (text: string) => text.trim().split('\n').filter(Boolean).at(-1);
