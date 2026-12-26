import { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Check, ChevronDown, MessageSquareText, Search, X } from 'lucide-react';
import type { FlowNature, TransactionDto, TransactionFacetsDto, TransactionPatch } from '@pfa/contracts';
import { api } from '../api/client';
import { FLOW_LABELS, categoryLabel, eur, signCls } from '../api/format';
import { Card } from '../components/ui';

const PAGE = 100;
/** Types-only import of the contracts keeps the browser bundle free of the server's CommonJS build. */
const FLOW_NATURES = Object.keys(FLOW_LABELS) as FlowNature[];
type SortKey = 'date' | 'label' | 'amount';
const RANGES = [
  { id: 'all', label: 'Tout' }, { id: '30d', label: '30 jours' }, { id: 'month', label: 'Ce mois-ci' },
  { id: 'prev', label: 'Mois dernier' }, { id: '3m', label: '3 mois' }, { id: 'year', label: 'Année' },
] as const;

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Presets are anchored on the LAST transaction, not on today: an export that stops three weeks ago
 *  must not make "Ce mois-ci" an empty list. */
function presetRange(id: string, last: string): { from: string; to: string } | null {
  const end = new Date(`${last}T00:00:00Z`);
  const y = end.getUTCFullYear(); const m = end.getUTCMonth();
  switch (id) {
    case '30d': return { from: iso(new Date(end.getTime() - 29 * 86_400_000)), to: last };
    case 'month': return { from: iso(new Date(Date.UTC(y, m, 1))), to: last };
    case 'prev': return { from: iso(new Date(Date.UTC(y, m - 1, 1))), to: iso(new Date(Date.UTC(y, m, 0))) };
    case '3m': return { from: iso(new Date(Date.UTC(y, m - 2, 1))), to: last };
    case 'year': return { from: `${y}-01-01`, to: last };
    default: return null;
  }
}

const dayLabel = (d: string) =>
  new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    .format(new Date(`${d}T12:00:00`));
const shortDate = (d: string) =>
  new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: 'short' }).format(new Date(`${d}T12:00:00`));

function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

/** Multi-select dropdown for categories: a native <details> popover, closed by an outside click or Escape. */
function CategoryFilter({ facets, value, onChange }:
  { facets: TransactionFacetsDto | undefined; value: string[]; onChange: (v: string[]) => void }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false;
    };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && ref.current) ref.current.open = false; };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, []);
  const set = new Set(value);
  const toggle = (c: string) => onChange(set.has(c) ? value.filter((x) => x !== c) : [...value, c]);
  return (
    <details className="multi" ref={ref}>
      <summary className="chip-toggle" aria-pressed={value.length > 0}>
        Catégorie{value.length ? ` · ${value.length}` : ''} <ChevronDown size={13} aria-hidden />
      </summary>
      <div className="multi-pop" role="group" aria-label="Catégories">
        <div className="multi-head">
          <button className="link-btn first" onClick={() => onChange([])} disabled={!value.length}>Tout effacer</button>
        </div>
        {facets?.categories.map((c) => (
          <label key={c.category} className="multi-item">
            <input type="checkbox" checked={set.has(c.category)} onChange={() => toggle(c.category)} />
            <span>{c.category ? categoryLabel(c.category) : 'Sans catégorie'}</span>
            <span className="cap">{c.count}</span>
          </label>))}
      </div>
    </details>
  );
}

function SortHead({ k, label, sort, dir, onSort, num }:
  { k: SortKey; label: string; sort: SortKey; dir: 'asc' | 'desc'; onSort: (k: SortKey) => void; num?: boolean }) {
  const on = sort === k;
  return (
    <th className={num ? 'n' : undefined} aria-sort={on ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button className="sort-btn" onClick={() => onSort(k)}>
        {label}
        <span className="sort-mark" aria-hidden>
          {on ? (dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />) : null}
        </span>
      </button>
    </th>
  );
}

/** Side panel: everything about one transaction, and the edit form. */
function Detail({ tx, facets, onClose, onSaved }:
  { tx: TransactionDto; facets: TransactionFacetsDto | undefined; onClose: () => void; onSaved: () => void }) {
  const [category, setCategory] = useState(tx.category ?? '');
  const [sub, setSub] = useState(tx.subcategory ?? '');
  const [flow, setFlow] = useState<FlowNature | ''>(tx.ruleId === 'manual' ? tx.flow : '');
  const [comment, setComment] = useState(tx.comment ?? '');
  useEffect(() => {
    setCategory(tx.category ?? ''); setSub(tx.subcategory ?? '');
    setFlow(tx.ruleId === 'manual' ? tx.flow : ''); setComment(tx.comment ?? '');
  }, [tx.id, tx.category, tx.subcategory, tx.flow, tx.ruleId, tx.comment]);

  const subs = facets?.categories.find((c) => c.category === category)?.subcategories ?? [];
  const src = { c: tx.srcCategory ?? '', s: tx.srcSubcategory ?? '' };
  const catChanged = category !== src.c || sub !== src.s;
  const dirty = category !== (tx.category ?? '') || sub !== (tx.subcategory ?? '')
    || flow !== (tx.ruleId === 'manual' ? tx.flow : '') || comment.trim() !== (tx.comment ?? '');

  const save = useMutation({
    mutationFn: (patch: TransactionPatch) => api.editTransaction(tx.id, patch),
    onSuccess: onSaved,
  });
  const submit = (extra: TransactionPatch = {}) => save.mutate({
    // a category equal to Bankin's is "no override": null removes it
    category: catChanged ? category || null : null,
    subcategory: catChanged ? sub || null : null,
    flow: flow || null,
    comment: comment.trim() || null,
    ...extra,
  });

  return (
    <aside className="tx-detail card" aria-label="Détail de la transaction">
      <div className="tx-detail-head">
        <div>
          <div className="cap">{dayLabel(tx.date)}</div>
          <h3>{tx.label}</h3>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Fermer le détail"><X size={16} /></button>
      </div>
      <div className={`tx-amount ${signCls(tx.amount)}`}>{eur(tx.amount, 2)}</div>
      <dl className="tx-facts">
        <dt>Compte</dt><dd>{tx.account}</dd>
        <dt>Catégorie Bankin'</dt>
        <dd>{tx.srcCategory ? categoryLabel(tx.srcCategory) : '—'}{tx.srcSubcategory ? ` · ${tx.srcSubcategory}` : ''}</dd>
        <dt>Nature</dt>
        <dd>{FLOW_LABELS[tx.flow]}
          <span className="cap">{tx.ruleId === 'manual' ? ' · choisie par toi'
            : tx.ruleId ? ` · règle « ${tx.ruleId} »` : ' · par défaut'}</span></dd>
        {tx.note && <><dt>Note Bankin'</dt><dd>{tx.note}</dd></>}
      </dl>

      <form className="tx-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <label>Catégorie
          <select value={category} onChange={(e) => { setCategory(e.target.value); setSub(''); }}>
            {facets?.categories.map((c) => (
              <option key={c.category} value={c.category}>{c.category ? categoryLabel(c.category) : 'Sans catégorie'}</option>))}
          </select>
        </label>
        <label>Sous-catégorie
          <select value={sub} onChange={(e) => setSub(e.target.value)}>
            <option value="">—</option>
            {subs.map((s) => <option key={s.subcategory} value={s.subcategory}>{s.subcategory}</option>)}
            {sub && !subs.some((s) => s.subcategory === sub) && <option value={sub}>{sub}</option>}
          </select>
        </label>
        <label>Nature du flux
          <select value={flow} onChange={(e) => setFlow(e.target.value as FlowNature | '')}>
            <option value="">Automatique (règles)</option>
            {FLOW_NATURES.map((n) => <option key={n} value={n}>{FLOW_LABELS[n]}</option>)}
          </select>
        </label>
        <label>Commentaire
          <textarea rows={3} maxLength={2000} value={comment} placeholder="Ajouter une note personnelle…"
                    onChange={(e) => setComment(e.target.value)} />
        </label>
        {save.error && <p className="tx-error" role="alert">{String(save.error.message ?? save.error)}</p>}
        <div className="tx-actions">
          <button type="submit" className="btn primary" disabled={!dirty || save.isPending}>Enregistrer</button>
          <button type="button" className="btn" disabled={save.isPending}
                  onClick={() => submit({ reviewed: !tx.reviewed })}>
            <Check size={13} aria-hidden /> {tx.reviewed ? 'Vérifiée' : 'Enregistrer et marquer vérifiée'}
          </button>
          {(tx.edited || tx.ruleId === 'manual') && (
            <button type="button" className="link-btn" disabled={save.isPending}
                    onClick={() => save.mutate({ category: null, subcategory: null, flow: null })}>
              Rétablir la classification d'origine
            </button>)}
        </div>
      </form>
    </aside>
  );
}

export default function Transactions() {
  const qc = useQueryClient();
  const meta = useQuery({ queryKey: ['meta'], queryFn: api.meta });
  const facets = useQuery({ queryKey: ['tx-facets'], queryFn: api.transactionFacets });
  const range = meta.data?.transactionRange ?? null;

  const [text, setText] = useState('');
  const q = useDebounced(text);
  const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [preset, setPreset] = useState<string>('all');
  const [cats, setCats] = useState<string[]>([]);
  const [account, setAccount] = useState('');
  const [sign, setSign] = useState<'' | 'in' | 'out'>('');
  const [flows, setFlows] = useState<FlowNature[]>([]);
  const [todo, setTodo] = useState(false);
  const [sort, setSort] = useState<SortKey>('date');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => setLimit(PAGE), [q, from, to, cats, account, sign, flows, todo, sort, dir]);

  const params = useMemo(() => ({
    q: q || undefined, from: from || undefined, to: to || undefined,
    category: cats.length ? cats.join('|') : undefined, account: account || undefined,
    sign: sign || undefined, flow: flows.length ? flows.join('|') : undefined,
    reviewed: todo ? '0' : undefined, sort, dir, limit: String(limit),
  }), [q, from, to, cats, account, sign, flows, todo, sort, dir, limit]);

  const res = useQuery({
    queryKey: ['tx', params], queryFn: () => api.searchTransactions(params),
    enabled: !!range, placeholderData: keepPreviousData,
  });
  const rows = res.data?.rows ?? [];
  const sel = rows.find((r) => r.id === selected) ?? null;

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['tx'] });
    void qc.invalidateQueries({ queryKey: ['tx-facets'] });
    void qc.invalidateQueries({ queryKey: ['flows'] });         // a reclassification moves the statistics
    void qc.invalidateQueries({ queryKey: ['meta'] });
  };
  const tick = useMutation({
    mutationFn: ({ id, reviewed }: { id: string; reviewed: boolean }) => api.editTransaction(id, { reviewed }),
    onSuccess: refresh,
  });

  // keyboard: "/" searches, ↑/↓ move through the list, Esc closes the panel, "r" toggles "vérifiée"
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
      if (e.key === '/' && !typing) { e.preventDefault(); searchRef.current?.focus(); return; }
      if (typing) { if (e.key === 'Escape') el.blur(); return; }
      if (e.key === 'Escape') setSelected(null);
      const i = rows.findIndex((r) => r.id === selected);
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault(); const n = rows[Math.min(i + 1, rows.length - 1)]; if (n) setSelected(n.id);
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault(); const n = rows[Math.max(i - 1, 0)]; if (n) setSelected(n.id);
      } else if (e.key === 'r' && sel) tick.mutate({ id: sel.id, reviewed: !sel.reviewed });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rows, selected, sel, tick]);

  useEffect(() => {
    document.querySelector('.tx-table tr[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const onSort = (k: SortKey) => {
    if (k === sort) setDir(dir === 'asc' ? 'desc' : 'asc');
    else { setSort(k); setDir(k === 'label' ? 'asc' : 'desc'); }
  };
  const applyPreset = (id: string) => {
    setPreset(id);
    const r = range ? presetRange(id, range.to) : null;
    setFrom(r?.from ?? ''); setTo(r?.to ?? '');
  };
  const filtered = !!(q || from || to || cats.length || account || sign || flows.length || todo);
  const reset = () => { setText(''); setCats([]); setAccount(''); setSign(''); setFlows([]); setTodo(false); applyPreset('all'); };
  const toggleFlow = (f: FlowNature) => setFlows(flows.includes(f) ? flows.filter((x) => x !== f) : [...flows, f]);

  if (meta.error) return <Card title="Erreur"><p className="note">{String(meta.error)}</p></Card>;
  if (meta.data && !range) {
    return <Card title="Aucune transaction">
      <p className="note">Lance <code>python3 -m pfa import-transactions &lt;export.csv&gt;</code>.</p></Card>;
  }

  const s = res.data?.sums;
  const total = res.data?.total ?? 0;
  const nUnclassified = facets.data?.natures.find((n) => n.flow === 'unclassified')?.count ?? 0;
  let lastDay = '';

  return (
    <div className={`stack${res.isFetching ? ' loading' : ''}`}>
      <section className="card tx-toolbar" aria-label="Recherche et filtres">
        <div className="tx-row">
          <label className="tx-search">
            <Search size={15} aria-hidden />
            <input ref={searchRef} type="search" value={text} onChange={(e) => setText(e.target.value)}
                   placeholder="Rechercher un libellé, un commentaire, un montant…  ( / )"
                   aria-label="Rechercher dans les transactions" />
          </label>
          <div className="tx-dates" role="group" aria-label="Période">
            <input type="date" value={from} min={range?.from} max={to || range?.to} aria-label="Du"
                   onChange={(e) => { setFrom(e.target.value); setPreset(''); }} />
            <span aria-hidden>→</span>
            <input type="date" value={to} min={from || range?.from} max={range?.to} aria-label="Au"
                   onChange={(e) => { setTo(e.target.value); setPreset(''); }} />
          </div>
          <div className="tbl-chips" role="group" aria-label="Périodes rapides">
            {RANGES.map((r) => (
              <button key={r.id} className="chip-toggle" aria-pressed={preset === r.id}
                      onClick={() => applyPreset(r.id)}>{r.label}</button>))}
          </div>
        </div>
        <div className="tx-row">
          <CategoryFilter facets={facets.data} value={cats} onChange={setCats} />
          <select value={account} onChange={(e) => setAccount(e.target.value)} aria-label="Compte">
            <option value="">Tous les comptes</option>
            {facets.data?.accounts.map((a) => <option key={a.account} value={a.account}>{a.account}</option>)}
          </select>
          <div className="seg" role="group" aria-label="Sens">
            {([['', 'Tout'], ['out', 'Dépenses'], ['in', 'Entrées']] as const).map(([v, l]) => (
              <button key={v} aria-pressed={sign === v} onClick={() => setSign(v)}>{l}</button>))}
          </div>
          <div className="tbl-chips" role="group" aria-label="Nature du flux">
            {FLOW_NATURES.map((f) => (
              <button key={f} className="chip-toggle" aria-pressed={flows.includes(f)}
                      onClick={() => toggleFlow(f)}>
                {FLOW_LABELS[f]}{f === 'unclassified' && nUnclassified ? ` · ${nUnclassified}` : ''}
              </button>))}
          </div>
          <button className="chip-toggle" aria-pressed={todo} onClick={() => setTodo(!todo)}>
            À vérifier{facets.data ? ` · ${facets.data.unreviewed}` : ''}
          </button>
          {filtered && <button className="link-btn" onClick={reset}>Réinitialiser</button>}
        </div>
      </section>

      <div className={`tx-layout${sel ? ' open' : ''}`}>
        <Card className="tx-list">
          <div className="tx-summary" aria-live="polite">
            <span><b>{total.toLocaleString('fr-FR')}</b> transaction{total > 1 ? 's' : ''}</span>
            {s && <>
              <span>entrées <b className="up">{eur(s.inflow, 2)}</b></span>
              <span>sorties <b className="down">{eur(s.outflow, 2)}</b></span>
              <span>net <b className={signCls(s.net)}>{eur(s.net, 2)}</b></span>
              <span>{s.unreviewed.toLocaleString('fr-FR')} à vérifier</span></>}
            <span className="cap tx-hint">↑ ↓ naviguer · r vérifiée · Échap fermer</span>
          </div>
          {res.error && <p className="note" role="alert">{String(res.error)}</p>}
          <div className="tx-scroll">
            <table className="tbl hoverable tx-table">
              <thead><tr>
                <th className="tx-tick"><span className="sr-only">Vérifiée</span></th>
                <SortHead k="date" label="Date" sort={sort} dir={dir} onSort={onSort} />
                <SortHead k="label" label="Description" sort={sort} dir={dir} onSort={onSort} />
                <th>Catégorie</th><th>Nature</th>
                <SortHead k="amount" label="Montant" sort={sort} dir={dir} onSort={onSort} num />
              </tr></thead>
              <tbody>
                {rows.flatMap((t) => {
                  const out = [];
                  if (sort === 'date' && t.date !== lastDay) {
                    lastDay = t.date;
                    out.push(<tr key={`d-${t.date}`} className="tx-day"><td colSpan={6}>{dayLabel(t.date)}</td></tr>);
                  }
                  out.push(
                    <tr key={t.id} aria-selected={t.id === selected} className={t.reviewed ? 'done' : undefined}
                        onClick={() => setSelected(t.id === selected ? null : t.id)}>
                      <td className="tx-tick" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" checked={t.reviewed} aria-label="Marquer comme vérifiée"
                               onChange={() => tick.mutate({ id: t.id, reviewed: !t.reviewed })} />
                      </td>
                      <td className="cap">{shortDate(t.date)}</td>
                      <td>
                        <div className="tx-label">{t.label}
                          {t.comment && <MessageSquareText size={13} aria-label="Commentaire" className="tx-ico" />}
                        </div>
                        {t.comment && <div className="cap tx-comment">{t.comment}</div>}
                      </td>
                      <td>
                        <span className="tx-cat">{t.category ? categoryLabel(t.category) : '—'}</span>
                        {t.subcategory && <span className="cap"> · {t.subcategory}</span>}
                        {t.edited && <span className="pill">modifiée</span>}
                      </td>
                      <td><span className={`nat nat-${t.flow}`}>{FLOW_LABELS[t.flow]}</span></td>
                      <td className={`n ${signCls(t.amount)}`}>{eur(t.amount, 2)}</td>
                    </tr>);
                  return out;
                })}
                {!rows.length && !res.isFetching && (
                  <tr><td colSpan={6} className="cap tx-empty">Aucune transaction ne correspond à ces filtres.</td></tr>)}
              </tbody>
            </table>
            {total > rows.length && (
              <div className="tx-more">
                <button className="btn" onClick={() => setLimit(limit + PAGE)}>
                  Afficher {Math.min(PAGE, total - rows.length)} de plus ({rows.length} / {total})
                </button>
              </div>)}
          </div>
        </Card>
        {sel && <Detail tx={sel} facets={facets.data} onClose={() => setSelected(null)} onSaved={refresh} />}
      </div>
    </div>
  );
}
