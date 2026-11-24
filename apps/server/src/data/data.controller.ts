import { Body, Controller, Get, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { DataService } from './data.service';
import { ExportService } from './export.service';
import { DomainError, badRequest } from '../common/http-error.filter';

const exportBody = z.object({
  // 10..256 chars (same bounds as pfa/crypto.py); a line break would truncate the stdin line
  password: z.string().min(10, 'mot de passe trop court : 10 caractères minimum')
    .max(256, 'mot de passe trop long : 256 caractères maximum')
    .refine((p) => !/[\r\n]/.test(p), 'le mot de passe ne peut pas contenir de saut de ligne'),
  includeRaw: z.boolean().default(true),
});

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** A web page from elsewhere must not be able to start an export through the user's browser. */
function assertLocalCaller(req: Request) {
  const origin = req.headers.origin;
  if (origin) {
    let host = '';
    try { host = new URL(origin).hostname; } catch { /* malformed: refused below */ }
    if (!LOOPBACK.has(host)) throw new DomainError('FORBIDDEN', 'origine refusée', 403);
  }
  if (!req.is('application/json')) {
    throw new DomainError('UNSUPPORTED', 'Content-Type application/json attendu', 415);
  }
}

const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '').replace('T', '-');

/** HTTP only: validate, delegate, serialise. */
@Controller('data')
export class DataController {
  constructor(private readonly data: DataService, private readonly exporter: ExportService) {}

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
}
