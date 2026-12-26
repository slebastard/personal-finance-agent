import { Body, Controller, Get, HttpCode, Param, Patch, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { FLOW_NATURES } from '@pfa/contracts';
import { assertLocalCaller } from '../common/local-caller';
import { PfaRunner, lastLine } from '../data/pfa-runner.service';
import { DomainError, badRequest } from '../common/http-error.filter';
import { FlowsService } from './flows.service';
import { resolvePeriod } from '../common/period';
import { notFound } from '../common/http-error.filter';

const patchBody = z.object({
  comment: z.string().max(2000, 'commentaire : 2000 caractères maximum').nullable().optional(),
  category: z.string().max(120).nullable().optional(),
  subcategory: z.string().max(120).nullable().optional(),
  flow: z.enum(FLOW_NATURES as unknown as [string, ...string[]]).nullable().optional(),
  reviewed: z.boolean().optional(),
}).strict();

/** HTTP only: validate, delegate, serialise. No arithmetic lives here. */
@Controller('flows')
export class FlowsController {
  constructor(private readonly flows: FlowsService, private readonly pfa: PfaRunner) {}

  /** The review page: filters, sort and paging are all applied by the server. */
  @Get('transactions/search')
  search(@Query() q: Record<string, string>) {
    const { from, to } = resolvePeriod(q, this.flows.range());
    const list = (v?: string) => (v ? v.split('|').filter(Boolean) : undefined);
    const flows = list(q['flow']);
    if (flows?.some((f) => !(FLOW_NATURES as readonly string[]).includes(f))) throw badRequest('nature inconnue');
    const limit = Math.min(Math.max(Number(q['limit'] ?? 100) || 100, 1), 500);
    const offset = Math.max(Number(q['offset'] ?? 0) || 0, 0);
    return this.flows.search(from, to, {
      q: q['q']?.slice(0, 200), categories: list(q['category']), flows, account: q['account'],
      reviewed: q['reviewed'] === '1' ? true : q['reviewed'] === '0' ? false : undefined,
      sign: q['sign'] === 'in' || q['sign'] === 'out' ? q['sign'] : undefined,
      sort: q['sort'] === 'amount' || q['sort'] === 'label' ? q['sort'] : 'date',
      dir: q['dir'] === 'asc' ? 'asc' : 'desc',
    }, limit, offset);
  }

  @Get('transactions/facets')
  facets() { return this.flows.facets(); }

  /** Comment / reclassify / tick one transaction. Python owns the write (data/transaction_edits.json +
   *  database), the server only relays — same guards and one-job lock as the other writes. */
  @Patch('transactions/:id')
  @HttpCode(200)
  async edit(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    assertLocalCaller(req);
    const parsed = patchBody.safeParse(body);
    if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message ?? 'requête invalide');
    if (!/^[0-9a-f]{32}$/.test(id) || !this.flows.byId(id)) throw notFound('NO_TRANSACTION', 'transaction introuvable');
    const res = await this.pfa.run(['tx-edit'], JSON.stringify({ id, patch: parsed.data }));
    if (res.code !== 0) {
      throw new DomainError('EDIT_FAILED', (lastLine(res.stderr) ?? 'modification refusée').replace(/^tx-edit: /, ''), 422);
    }
    return this.flows.byId(id);
  }

  @Get()
  aggregate(@Query() q: Record<string, string>) {
    const { from, to } = resolvePeriod(q, this.flows.range());
    return this.flows.aggregate(from, to);
  }

  @Get('transactions')
  transactions(@Query() q: Record<string, string>) {
    const { from, to } = resolvePeriod(q, this.flows.range());
    const limit = Math.min(Number(q['limit'] ?? 200) || 200, 1000);
    const offset = Math.max(Number(q['offset'] ?? 0) || 0, 0);
    return { from, to, ...this.flows.page(from, to, q['flow'], q['category'], limit, offset) };
  }

  @Get('subscriptions')
  subscriptions() {
    const s = this.flows.subscriptions();
    if (!s) throw notFound('NO_TRANSACTIONS', 'aucune transaction importée');
    return s;
  }

  @Get('savings-capacity')
  savings() {
    const s = this.flows.savingsCapacity();
    if (!s) throw notFound('NO_TRANSACTIONS', 'aucune transaction importée');
    return s;
  }
}
