import { useMemo, useState } from 'react';
import type { CorrelationDto } from '@pfa/contracts';
import { Chart } from '../charts/Chart';
import { correlationOption, shortName } from '../charts/correlation';
import { Segmented } from './ui';

/**
 * Correlation matrix between the listed lines. Which lines go in it is chosen with chips (all by
 * default), or follows the filter of the table next to it. Display only: every coefficient is
 * computed by `pfa`, and a subset of lines is simply a sub-matrix of the full one.
 */
export function CorrelationView({ corr, tableVisible }:
  { corr: CorrelationDto; tableVisible: Set<string> | null }) {
  const [windowKey, setWindowKey] = useState(corr.windows[0]?.key ?? '');
  const [follow, setFollow] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(corr.lines.map((l) => l.isin)));

  const active = follow && tableVisible ? tableVisible : chosen;
  const picked = useMemo(() => corr.lines.flatMap((l, i) => (active.has(l.isin) ? [i] : [])),
                         [corr.lines, active]);
  const w = corr.windows.find((x) => x.key === windowKey) ?? corr.windows[0];
  const option = useMemo(() => (w && picked.length >= 2
    ? correlationOption(corr.lines, w, picked, corr.minObs) : null), [corr, w, picked]);

  const toggle = (isin: string) => setChosen((s) => {
    const next = new Set(s);
    if (next.has(isin)) next.delete(isin); else next.add(isin);
    return next;
  });

  if (!w) return <p className="note">Pas de données de corrélation (relancez le serveur pour obtenir la dernière version).</p>;

  return (
    <>
      <div className="tbl-tools">
        <Segmented label="Période" value={windowKey} onChange={setWindowKey}
                   options={corr.windows.map((x) => ({ value: x.key, label: x.label }))} />
        <label className="cap" style={{ margin: 0, display: 'inline-flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
          Suivre le filtre du tableau
        </label>
      </div>
      <div className="corr-picker" role="group" aria-label="Lignes de la matrice">
        {corr.lines.map((l) => (
          <button key={l.isin} type="button" className="chip-toggle" title={l.name} disabled={follow}
                  aria-pressed={active.has(l.isin)} onClick={() => toggle(l.isin)}>
            {shortName(l.name, 26)}</button>))}
      </div>
      <div className="tbl-tools" style={{ marginBottom: 0 }}>
        <span className="cap" style={{ margin: 0 }}>{picked.length} sur {corr.lines.length} lignes</span>
        {!follow && (<>
          <button type="button" className="link-btn first"
                  onClick={() => setChosen(new Set(corr.lines.map((l) => l.isin)))}>Tout</button>
          <button type="button" className="link-btn first" onClick={() => setChosen(new Set())}>Aucune</button>
        </>)}
      </div>
      {option
        // cells stay roughly square: the height grows with the number of lines (the panel scrolls)
        ? <Chart option={option} height={120 + 42 * picked.length}
                 ariaLabel="Matrice de corrélation entre les lignes" />
        : <p className="note">{picked.length === 0 ? 'Aucune ligne cotée dans la sélection.'
            : 'Il faut au moins deux lignes cotées pour une matrice.'}</p>}
      <p className="cap" style={{ margin: 0 }}>
        Corrélation des rendements hebdomadaires (cours justETF, hors dividendes), {w.samples} semaines au plus ·
        1 = les deux lignes montent et baissent ensemble, 0 = aucun lien, −1 = en sens inverse.
        Les rendements, pas les cours : deux courbes qui montent toutes les deux ne sont pas pour autant corrélées.
      </p>
    </>
  );
}
