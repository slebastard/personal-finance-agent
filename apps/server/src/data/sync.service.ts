import { Injectable } from '@nestjs/common';
import type { SyncResultDto } from '@pfa/contracts';
import { DomainError } from '../common/http-error.filter';
import { PfaRunner, lastLine } from './pfa-runner.service';

/**
 * Runs `pfa sync` exactly as the /snapshot skill does (fetch Finary read-only, archive, map, reconcile, load,
 * refresh the dashboard), then reads what it recorded with `pfa runs --json` and `pfa gaps` — the same follow-up
 * steps the skill performs. Nothing is re-implemented here: figures and warnings are Python's.
 */
@Injectable()
export class SyncService {
  constructor(private readonly pfa: PfaRunner) {}

  run(): Promise<SyncResultDto> {
    return this.pfa.exclusive(async (run) => {
      const sync = await run(['sync']);
      const log = sync.stdout.toString('utf-8');
      if (sync.code !== 0) {
        const msg = (lastLine(sync.stderr) ?? lastLine(log) ?? `code de sortie ${sync.code}`)
          .replace(/^sync failed: /, '');
        throw new DomainError('SYNC_FAILED', msg, 502);
      }
      const warnings = [...log.matchAll(/^\s*⚠\s*(.+)$/gm)].map((m) => m[1]!.trim());

      let latest: Record<string, any> | undefined;
      try {
        const rows = JSON.parse((await run(['runs', '--json', '--limit', '5'])).stdout.toString('utf-8')) as Record<string, any>[];
        latest = rows.find((r) => r['kind'] === 'snapshot');
      } catch { /* the sync itself succeeded: the summary just has fewer fields */ }
      let gapCount: number | null = null;
      try {
        const gaps = JSON.parse((await run(['gaps'])).stdout.toString('utf-8'));
        gapCount = Array.isArray(gaps) ? gaps.length : null;
      } catch { /* idem */ }

      return {
        runId: latest?.['run_id'] ?? null, asOf: latest?.['as_of'] ?? null,
        totalValue: latest?.['total_value'] ?? null, overviewTotal: latest?.['overview_total'] ?? null,
        reconGap: latest?.['recon_gap'] ?? null, oldestSync: latest?.['oldest_sync'] ?? null,
        warnings, gapCount,
      };
    });
  }
}
