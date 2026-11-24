import { resolve } from 'node:path';

/** PFA_ROOT mirrors the Python package, so tests can point at a throwaway tree. */
const root = process.env.PFA_ROOT ?? resolve(__dirname, '../../../..');

export const config = {
  root,
  /** Where the Python package lives: it can differ from `root` when PFA_ROOT points at another data tree. */
  codeRoot: resolve(__dirname, '../../../..'),
  python: process.env.PFA_PYTHON ?? 'python3',
  dbPath: resolve(root, 'data/finance.db'),
  generatedDir: resolve(root, 'data/generated'),
  port: Number(process.env.PFA_PORT ?? 3001),
  webDir: resolve(root, 'dashboards/app'),
};
