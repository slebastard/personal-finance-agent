import { Injectable } from '@nestjs/common';
import { DomainError } from '../common/http-error.filter';
import { PfaRunner, lastLine } from './pfa-runner.service';

/**
 * Builds the encrypted export by running `pfa export-data --stdout`: the archive is encrypted in memory
 * by the child, so no plaintext file is ever written.
 */
@Injectable()
export class ExportService {
  constructor(private readonly pfa: PfaRunner) {}

  async run(password: string, includeRaw: boolean): Promise<Buffer> {
    const r = await this.pfa.run(
      ['export-data', '--stdout', '--password-stdin', ...(includeRaw ? [] : ['--no-raw'])], `${password}\n`);
    if (r.code === 0) return r.stdout;
    throw new DomainError('EXPORT_FAILED', lastLine(r.stderr) ?? `code de sortie ${r.code}`,
                          r.code === 2 ? 400 : 500);
  }
}
