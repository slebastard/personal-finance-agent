import { Body, Controller, Get, HttpCode, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { DataService } from './data.service';
import { ExportService } from './export.service';
import { ImportService } from './import.service';
import { SyncService } from './sync.service';
import { DomainError, badRequest } from '../common/http-error.filter';

const exportBody = z.object({
  // 10..256 chars (same bounds as pfa/crypto.py); a line break would truncate the stdin line
  password: z.string().min(10, 'mot de passe trop court : 10 caractères minimum')
    .max(256, 'mot de passe trop long : 256 caractères maximum')
    .refine((p) => !/[\r\n]/.test(p), 'le mot de passe ne peut pas contenir de saut de ligne'),
  includeRaw: z.boolean().default(true),
});

const passwordSchema = exportBody.shape.password;
const MAX_PASSWORD_BYTES = 1024;

/**
 * Import upload framing (raw bytes, so a big archive needs neither base64 nor multipart):
 *   uint16 big-endian N | N bytes of UTF-8 password | the archive.
 * The password is therefore in neither the URL, nor a header, nor a field a logger might print.
 */
function parseImportFrame(buf: unknown): { password: string; archive: Buffer } {
  if (!Buffer.isBuffer(buf) || buf.length < 2) throw badRequest('requête invalide');
  const n = buf.readUInt16BE(0);
  if (n === 0 || n > MAX_PASSWORD_BYTES || buf.length < 2 + n) throw badRequest('requête invalide');
  const parsed = passwordSchema.safeParse(buf.subarray(2, 2 + n).toString('utf-8'));
  if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message ?? 'mot de passe invalide');
  return { password: parsed.data, archive: buf.subarray(2 + n) };
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** A web page from elsewhere must not be able to start an export through the user's browser. */
function assertLocalCaller(req: Request, contentType = 'application/json') {
  const origin = req.headers.origin;
  if (origin) {
    let host = '';
    try { host = new URL(origin).hostname; } catch { /* malformed: refused below */ }
    if (!LOOPBACK.has(host)) throw new DomainError('FORBIDDEN', 'origine refusée', 403);
  }
  if (!req.is(contentType)) {
    throw new DomainError('UNSUPPORTED', `Content-Type ${contentType} attendu`, 415);
  }
}

const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '').replace('T', '-');

/** HTTP only: validate, delegate, serialise. */
@Controller('data')
export class DataController {
  constructor(private readonly data: DataService, private readonly exporter: ExportService,
              private readonly importer: ImportService, private readonly syncer: SyncService) {}

  @Get('snapshots')
  snapshots() { return this.data.snapshots(); }

  @Post('export')
  async export(@Req() req: Request, @Res() res: Response, @Body() body: unknown) {
    assertLocalCaller(req);
    const parsed = exportBody.safeParse(body);
    if (!parsed.success) {
      throw badRequest(parsed.error.issues[0]?.message ?? 'requête invalide');
    }
    const blob = await this.exporter.run(parsed.data.password, parsed.data.includeRaw);
    res.status(200);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="pfa-export-${stamp()}.zip.enc"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(blob);
  }

  /** Starts `pfa sync` and answers when it is done (can take a minute). No body is read: it only needs the same
   *  loopback + JSON guards as the other writes, so a page from elsewhere cannot trigger it. */
  @Post('sync')
  @HttpCode(200)
  sync(@Req() req: Request) {
    assertLocalCaller(req);
    return this.syncer.run();
  }

  /** Body: raw bytes, see `parseImportFrame`. `?overwrite=1` replaces differing files (the old ones are backed up). */
  @Post('import')
  @HttpCode(200)
  async import(@Req() req: Request, @Query('overwrite') overwrite?: string) {
    assertLocalCaller(req, 'application/octet-stream');
    const { password, archive } = parseImportFrame(req.body);
    return this.importer.run(archive, password, overwrite === '1');
  }
}
