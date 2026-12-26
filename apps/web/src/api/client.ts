import type {
  CompanyDto, FlowsDto, FundCompaniesDto, GlossaryEntry, InstrumentDto, LearnPromptDto,
  ImportResultDto, LookthroughDto, MetaDto, ReportDto, SavingsCapacityDto, SnapshotRowDto, SubscriptionsDto, SyncResultDto, TransactionDto, TransactionFacetsDto, TransactionPatch, TransactionSearchDto, ApiError,
} from '@pfa/contracts';

/**
 * THE isolation point: the only module that knows how data reaches the client.
 *
 * Today it fetches `/api/v1/*`. For dated archives the same codebase is built with
 * VITE_DATA_MODE=inline, which reads a payload embedded in the page instead — so an archived HTML
 * stays double-clickable and readable offline without a second rendering engine to maintain.
 */
const BASE = '/api/v1';
const INLINE = import.meta.env.VITE_DATA_MODE === 'inline';

declare global {
  interface Window { PFA_DATA?: Record<string, unknown> }
}

type Query = Record<string, string | undefined>;

async function get<T>(path: string, params?: Query): Promise<T> {
  if (INLINE) {
    const key = path.split('?')[0]!;
    const data = window.PFA_DATA?.[key];
    if (data === undefined) throw new Error(`archive: aucune donnée embarquée pour ${key}`);
    return data as T;
  }
  const qs = params
    ? '?' + new URLSearchParams(
        Object.entries(params).filter(([, v]) => v !== undefined) as [string, string][])
    : '';
  const res = await fetch(`${BASE}${path}${qs}`);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiError | null;
    throw new Error(body?.error?.message ?? `HTTP ${res.status} sur ${path}`);
  }
  return res.json() as Promise<T>;
}

export interface Period extends Query { from?: string; to?: string; month?: string }

export const api = {
  meta: () => get<MetaDto>('/meta'),
  report: (asOf?: string) => get<ReportDto>('/report', { asOf }),
  instrument: (isin: string, asOf?: string) =>
    get<InstrumentDto>(`/instruments/${isin}`, { asOf }),
  fundCompanies: (isin: string, asOf?: string) =>
    get<FundCompaniesDto>(`/instruments/${isin}/companies`, { asOf }),
  lookthrough: (asOf?: string) => get<LookthroughDto>('/portfolio/lookthrough', { asOf }),
  company: (isin: string, asOf?: string) => get<CompanyDto>(`/companies/${isin}`, { asOf }),
  learnPrompts: (isin?: string) => get<LearnPromptDto[]>('/learn/prompts', { isin }),
  glossary: () => get<Record<string, GlossaryEntry>>('/reference/glossary'),
  flows: (p: Period) => get<FlowsDto>('/flows', p),
  transactions: (p: Period & Query) =>
    get<{ from: string; to: string; total: number; rows: TransactionDto[] }>(
      '/flows/transactions', p),
  searchTransactions: (p: Query) => get<TransactionSearchDto>('/flows/transactions/search', p),
  transactionFacets: () => get<TransactionFacetsDto>('/flows/transactions/facets'),
  /** Comment / reclassify / tick one transaction. Python writes it; the server only relays. */
  editTransaction: async (id: string, patch: TransactionPatch): Promise<TransactionDto> => {
    const res = await fetch(`${BASE}/flows/transactions/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as ApiError | null;
      throw new Error(body?.error?.message ?? `HTTP ${res.status} sur la modification`);
    }
    return res.json() as Promise<TransactionDto>;
  },
  snapshots: () => get<SnapshotRowDto[]>('/data/snapshots'),
  /** Encrypted archive of all the data, built by the server (Python oracle). The password is sent once,
   *  in the body of a loopback request, and is never kept. */
  exportData: async (password: string, includeRaw: boolean): Promise<{ blob: Blob; filename: string }> => {
    const res = await fetch(`${BASE}/data/export`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, includeRaw }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as ApiError | null;
      throw new Error(body?.error?.message ?? `HTTP ${res.status} sur /data/export`);
    }
    const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1];
    return { blob: await res.blob(), filename: name ?? 'pfa-export.zip.enc' };
  },
  /** Import of an encrypted export. Raw upload framed as `uint16 N | password | archive` (see the server),
   *  so the password is never in a URL or a header. `code` on the thrown error lets the UI react to a conflict. */
  importData: async (file: File, password: string, overwrite: boolean): Promise<ImportResultDto> => {
    const pw = new TextEncoder().encode(password);
    const body = new Blob([new Uint8Array([pw.length >> 8, pw.length & 255]), pw, file]);
    const res = await fetch(`${BASE}/data/import${overwrite ? '?overwrite=1' : ''}`, {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body,
    });
    if (!res.ok) {
      const err = ((await res.json().catch(() => null)) as ApiError | null)?.error;
      throw Object.assign(new Error(err?.message ?? `HTTP ${res.status} sur /data/import`), { code: err?.code });
    }
    return res.json() as Promise<ImportResultDto>;
  },
  /** Runs `pfa sync` on the server and answers when it is done (can take a minute). */
  sync: async (): Promise<SyncResultDto> => {
    const res = await fetch(`${BASE}/data/sync`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as ApiError | null;
      throw new Error(body?.error?.message ?? `HTTP ${res.status} sur /data/sync`);
    }
    return res.json() as Promise<SyncResultDto>;
  },
  subscriptions: () => get<SubscriptionsDto>('/flows/subscriptions'),
  savingsCapacity: () => get<SavingsCapacityDto>('/flows/savings-capacity'),
};
