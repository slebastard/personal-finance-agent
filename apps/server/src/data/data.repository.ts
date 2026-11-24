import { Injectable } from '@nestjs/common';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { SqliteProvider } from '../database/sqlite.provider';
import { config } from '../config/config';

export interface SnapshotRow {
  as_of: string; source: string | null; total_value: number | null; loaded_at: string | null;
  run_id: string | null; status: string | null; started_at: string | null; transport: string | null;
  recon_gap: number | null; oldest_sync: string | null; accounts: number; holdings: number;
}

/** The only place SQL about the snapshots on hand lives. */
@Injectable()
export class DataRepository {
  constructor(private readonly sqlite: SqliteProvider) {}

  snapshots(): SnapshotRow[] {
    return this.sqlite.all<SnapshotRow>(
      'SELECT s.as_of, s.source, s.total_value, s.loaded_at, r.run_id, r.status, r.started_at, '
      + 'r.transport, r.recon_gap, r.oldest_sync, '
      + '(SELECT COUNT(*) FROM account_values v WHERE v.as_of=s.as_of) AS accounts, '
      + '(SELECT COUNT(*) FROM holdings h WHERE h.as_of=s.as_of) AS holdings '
      + 'FROM snapshots s LEFT JOIN runs r ON r.run_id=s.run_id ORDER BY s.as_of DESC');
  }

  rawArchived(asOf: string): boolean {
    const dir = join(config.root, 'data', 'raw', asOf);
    return existsSync(dir) && readdirSync(dir).length > 0;
  }
}
