import { Injectable } from '@nestjs/common';
import type { SnapshotRowDto } from '@pfa/contracts';
import { DataRepository } from './data.repository';
import { round2 } from '../common/money';

@Injectable()
export class DataService {
  constructor(private readonly repo: DataRepository) {}

  /** Mirror of `analytics.snapshots_overview` (the oracle; parity.test.ts compares them). */
  snapshots(): SnapshotRowDto[] {
    return this.repo.snapshots().map((r) => ({
      asOf: r.as_of,
      totalValue: r.total_value === null ? null : round2(r.total_value),
      source: r.source, accounts: r.accounts, holdings: r.holdings,
      runId: r.run_id, runStatus: r.status, transport: r.transport,
      syncedAt: r.started_at ?? r.loaded_at,
      reconGap: r.recon_gap === null ? null : round2(r.recon_gap),
      oldestSync: r.oldest_sync,
      rawArchived: this.repo.rawArchived(r.as_of),
    }));
  }
}
