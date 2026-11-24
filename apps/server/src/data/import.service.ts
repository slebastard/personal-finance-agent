import { Injectable } from '@nestjs/common';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ImportResultDto } from '@pfa/contracts';
import { DomainError } from '../common/http-error.filter';
import { PfaRunner, lastLine } from './pfa-runner.service';

export const ENCRYPTED_MAGIC = Buffer.from('PFAENC1\n', 'latin1');

/**
 * Imports an ENCRYPTED export by running `pfa import-data --json`. The upload is parked in a private
 * temporary folder (0700, file 0600) for the child to read, and removed whatever happens. Decryption,
 * validation of the archive as untrusted input, the whitelist of destinations, the backup of replaced
 * files and the database rebuild are all Python's — nothing of that is duplicated here.
 */
@Injectable()
export class ImportService {
  constructor(private readonly pfa: PfaRunner) {}

  async run(archive: Buffer, password: string, overwrite: boolean): Promise<ImportResultDto> {
    if (archive.length < ENCRYPTED_MAGIC.length || !archive.subarray(0, ENCRYPTED_MAGIC.length).equals(ENCRYPTED_MAGIC)) {
      throw new DomainError('NOT_ENCRYPTED', "ce fichier n'est pas un export chiffré de cette application", 400);
    }
    const dir = mkdtempSync(join(tmpdir(), 'pfa-upload-'));
    try {
      const file = join(dir, 'archive.zip.enc');
      writeFileSync(file, archive, { mode: 0o600 });
      const r = await this.pfa.run(
        ['import-data', file, '--password-stdin', '--json', ...(overwrite ? ['--overwrite'] : [])],
        `${password}\n`);
      let doc: Record<string, unknown> | undefined;
      try { doc = JSON.parse(lastLine(r.stdout.toString('utf-8')) ?? ''); } catch { /* reported below */ }
      if (r.code === 0 && doc?.['ok'] === true) {
        return {
          createdAt: (doc['created_at'] as string | null) ?? null,
          files: doc['files'] as number, new: doc['new'] as number,
          identical: doc['identical'] as number, replaced: doc['conflicts'] as number,
          backup: (doc['backup'] as string | null) ?? null,
        };
      }
      const message = (doc?.['message'] as string | undefined) ?? lastLine(r.stderr) ?? `code de sortie ${r.code}`;
      if (doc?.['code'] === 'conflict') {
        throw new DomainError('IMPORT_CONFLICT', message, 409, { conflicts: doc['conflicts'] });
      }
      throw new DomainError('IMPORT_REFUSED', message.replace(/^archive refusée : /, ''), r.code === 2 ? 400 : 500);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
