import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { PositionDto } from '@pfa/contracts';
import { ENVELOPE_LABELS, eur, pct, signCls } from '../api/format';
import { Variation } from './Variation';

type Key = 'name' | 'envelope' | 'value' | 'weight' | 'pnl' | 'pnlPct' | 'l7d' | 'lm' | 'l3m' | 'ly' | 'ter';
type Sort = { key: Key; dir: 1 | -1 } | null;

const envName = (e: string) => ENVELOPE_LABELS[e] ?? e;

const COLS: { key: Key; label: string; title?: string; num?: boolean }[] = [
  { key: 'name', label: 'Ligne' },
  { key: 'envelope', label: 'Enveloppe' },
  { key: 'value', label: 'Valeur', num: true },
  { key: 'weight', label: 'Poids', num: true },
  { key: 'pnl', label: '+/− latente', num: true },
  { key: 'pnlPct', label: '%', num: true },
  { key: 'l7d', label: 'L7D', title: 'Variation sur 7 jours', num: true },
  { key: 'lm', label: 'LM', title: 'Variation sur 1 mois', num: true },
  { key: 'l3m', label: 'L3M', title: 'Variation sur 3 mois', num: true },
  { key: 'ly', label: 'LY', title: 'Variation sur 1 an', num: true },
  { key: 'ter', label: 'TER', num: true },
];

/** The value a column sorts on. null = unknown (a missing figure is never a zero). */
function sortValue(p: PositionDto, key: Key): number | string | null {
  switch (key) {
    case 'name': return p.name;
    case 'envelope': return envName(p.envelope);
    case 'value': return p.value;
    case 'weight': return p.weight;
    case 'pnl': return p.pnl;
    case 'pnlPct': return p.pnlPct;
    case 'l7d': return p.variations?.l7d?.pct ?? null;
    case 'lm': return p.variations?.lm?.pct ?? null;
    case 'l3m': return p.variations?.l3m?.pct ?? null;
    case 'ly': return p.variations?.ly?.pct ?? null;
    case 'ter': return p.ter;
  }
}

/** Lower-case and strip accents, so "societe" finds "Société" and "eur" finds "EUR". */
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function matches(p: PositionDto, query: string): boolean {
  const q = fold(query.trim());
  if (!q) return true;
  return fold(p.name).includes(q) || (p.isin ?? '').toLowerCase().includes(q);
}

/**
 * The "Détail lignes" table: sortable columns (ascending / descending), an envelope filter and a
 * search over the line's name or ISIN. Display only — every figure arrives already computed.
 */
export function PositionsTable({ positions, onHover, onVisible, fill }:
  { positions: PositionDto[];
    /** ISIN of the row under the pointer or focus (null when it leaves, or for a line without ISIN). */
    onHover?: (isin: string | null) => void;
    /** The rows that survive the envelope filter and the search, whatever the sort. */
    onVisible?: (rows: PositionDto[]) => void;
    /** Fill the parent's height: the table scrolls inside, its header stays in view. */
    fill?: boolean }) {
  const [sort, setSort] = useState<Sort>(null);          // null = the order the API serves (weight)
  const [envelopes, setEnvelopes] = useState<Set<string>>(new Set());   // empty = all
  const [query, setQuery] = useState('');

  // only the envelopes that actually hold a line, in the order they first appear
  const available = useMemo(() => [...new Set(positions.map((p) => p.envelope))], [positions]);

  const rows = useMemo(() => {
    const kept = positions.filter((p) =>
      (envelopes.size === 0 || envelopes.has(p.envelope)) && matches(p, query));
    if (!sort) return kept;
    return [...kept].sort((a, b) => {
      const va = sortValue(a, sort.key); const vb = sortValue(b, sort.key);
      if (va === null && vb === null) return 0;
      if (va === null) return 1;            // unknown values always sink, whatever the direction
      if (vb === null) return -1;
      const c = typeof va === 'string' && typeof vb === 'string'
        ? va.localeCompare(vb, 'fr', { sensitivity: 'base' })
        : (va as number) - (vb as number);
      return c * sort.dir;
    });
  }, [positions, envelopes, query, sort]);

  // report the filtered set (sorting does not change it, so a re-sort never redraws the chart)
  const visibleKey = useMemo(() => rows.map((p) => p.key).sort().join('|'), [rows]);
  useEffect(() => { onVisible?.(rows); },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleKey]);

  const toggleSort = (key: Key, num: boolean | undefined) => setSort((s) =>
    // a first click puts the largest figure (or A) first; the next clicks flip, never "unsort"
    s?.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: num ? -1 : 1 });
  const toggleEnvelope = (e: string) => setEnvelopes((s) => {
    const next = new Set(s);
    if (next.has(e)) next.delete(e); else next.add(e);
    return next;
  });
  const filtered = envelopes.size > 0 || query.trim() !== '';

  return (
    <div className={fill ? 'tbl-fill' : undefined}>
      <div className="tbl-tools">
        <input type="search" className="tbl-search" value={query} placeholder="Rechercher un nom ou un ISIN"
               aria-label="Rechercher une ligne par nom ou ISIN"
               onChange={(e) => setQuery(e.target.value)} />
        <div className="tbl-chips" role="group" aria-label="Filtrer par enveloppe">
          {available.map((e) => (
            <button key={e} type="button" className="chip-toggle" aria-pressed={envelopes.has(e)}
                    onClick={() => toggleEnvelope(e)}>{envName(e)}</button>))}
        </div>
        <span className="cap" aria-live="polite">
          {filtered ? `${rows.length} sur ${positions.length} lignes` : `${positions.length} lignes`}
          {filtered && (
            <button type="button" className="link-btn"
                    onClick={() => { setEnvelopes(new Set()); setQuery(''); }}>Réinitialiser</button>)}
        </span>
      </div>
      <div className={fill ? 'tbl-scroll' : undefined} style={fill ? undefined : { overflowX: 'auto' }}>
        <table className={fill ? 'tbl hoverable' : 'tbl'} onMouseLeave={() => onHover?.(null)}>
          <thead><tr>{COLS.map((c) => (
            <th key={c.key} className={c.num ? 'n' : undefined} title={c.title}
                aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
              <button type="button" className="sort-btn" onClick={() => toggleSort(c.key, c.num)}>
                {c.label}
                <span aria-hidden="true" className="sort-mark">
                  {sort?.key === c.key ? (sort.dir === 1 ? '▲' : '▼') : ''}</span>
              </button>
            </th>))}</tr></thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.key} onMouseEnter={() => onHover?.(p.isin)}
                  onFocus={() => onHover?.(p.isin)} onBlur={() => onHover?.(null)}>
                <td>{p.isin ? <Link to={`/instruments/${p.isin}`}>{p.name}</Link> : p.name}<br />
                  <span className="cap">{p.isin ?? p.kind}</span>
                  {!p.hasInstrumentData && !['cash', 'fonds_euros'].includes(p.kind) && (
                    <span className="pill"> à documenter</span>)}</td>
                <td>{envName(p.envelope)}</td>
                <td className="n">{eur(p.value)}</td>
                <td className="n">{pct(p.weight)}</td>
                <td className={`n ${signCls(p.pnl)}`}>{eur(p.pnl)}</td>
                <td className={`n ${signCls(p.pnlPct)}`}>{pct(p.pnlPct, 1, true)}</td>
                <Variation cell={p.variations?.l7d} />
                <Variation cell={p.variations?.lm} />
                <Variation cell={p.variations?.l3m} />
                <Variation cell={p.variations?.ly} />
                <td className="n">{pct(p.ter, 2)}</td>
              </tr>))}
            {rows.length === 0 && (
              <tr><td colSpan={COLS.length} className="cap">Aucune ligne ne correspond à ce filtre.</td></tr>)}
          </tbody>
        </table>
      </div>
    </div>
  );
}
