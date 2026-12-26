import type { Request } from 'express';
import { DomainError } from './http-error.filter';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** A web page from elsewhere must not be able to start an export through the user's browser. */
export function assertLocalCaller(req: Request, contentType = 'application/json') {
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

