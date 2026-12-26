import { useEffect } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import {
  ASSET_LABELS, ENVELOPE_LABELS, SECTOR_LABELS,
  eur, pct, signCls, signedEur,
} from '../api/format';
import { Chart } from '../charts/Chart';
import { bars } from '../charts/bars';
import { totalOption } from '../charts/timeseries';
import { Card, TableTwin, Tile } from '../components/ui';
import { LookthroughBlock } from '../components/LookthroughBlock';
import { Delta, Figure } from '../components/Delta';
import { EnvelopeBreakdown } from '../components/EnvelopeBreakdown';
import { GeoExposure } from '../components/GeoExposure';
import { Tabs } from '../components/Tabs';
import { isSectionId } from '../layout/portfolioSections';
import type { BucketRow } from '@pfa/contracts';

const label = (m: Record<string, string>) => (b: string) => m[b] ?? b;

/** One ranked-bars view of a look-through dimension, with its exact figures beside it. */
function BarsView({ caption, rows, naming, total, targets, head, aria }:
  { caption: string; rows: BucketRow[]; naming: (b: string) => string; total: number;
    targets?: Record<string, number>; head: string; aria: string }) {
  return (
    <div className="stack">
      <p className="cap" style={{ margin: 0 }}>{caption}</p>
      <div className="geo-grid">
        <Chart option={bars(rows, naming, total, targets)}
               height={Math.max(rows.length * 30, 120)} ariaLabel={aria} />
        <TableTwin open head={[head, 'Montant', 'Part']}
          rows={rows.map((r) => [naming(r.bucket), eur(r.value), pct(r.pct)])} summary="Chiffres" />
      </div>
    </div>);
}

const SCROLL_MARGIN = { scrollMarginTop: 88 };

export default function Portfolio() {
  const { data, isLoading, error } = useQuery({ queryKey: ['report'], queryFn: () => api.report() });
  const { section } = useParams();
  const { key } = useLocation();

  // /portfolio/<section> opens the page at that section; the location key re-fires it when the
  // same rail link is clicked again after scrolling away. Plain /portfolio goes back to the top.
  useEffect(() => {
    if (!data) return;
    if (isSectionId(section)) document.getElementById(section)?.scrollIntoView({ block: 'start' });
    else window.scrollTo({ top: 0 });
  }, [data, section, key]);

  if (error) return <Card title="Erreur"><p className="note">{String(error)}</p></Card>;
  if (!data) return <p className="cap">{isLoading ? 'Chargement…' : null}</p>;

  const ex = data.exposure;
  const invested = data.positions.filter((p) => p.kind !== 'cash')
    .reduce((s, p) => s + p.value, 0);
  const withPnl = data.positions.filter((p) => p.pnl !== null);
  const pnl = withPnl.reduce((s, p) => s + (p.pnl ?? 0), 0);
  const cost = withPnl.reduce((s, p) => s + (p.costBasis ?? 0), 0);
  const targets = Object.fromEntries(
    Object.entries(data.driftVsTargets).map(([dim, rows]) =>
      [dim, Object.fromEntries((rows ?? []).map((r) => [r.bucket, r.target]))]));

  return (
    <>
      <section className="split">
        <div className="stack">
          <header className="app">
            <div>
              <h1>Patrimoine financier · au {data.asOf}</h1>
              <div className="hero"><Figure text={eur(data.totalValue)} /></div>
              <div className="sub">
                {data.changeVsPrevious !== null && (
                  <Delta value={data.changeVsPrevious}>{signedEur(data.changeVsPrevious)}</Delta>)}
                {data.previousAsOf && ` depuis le ${data.previousAsOf}`}
              </div>
            </div>
            <div className="sub">Source : Finary (lecture seule) · décompositions : Boursorama / justETF</div>
          </header>

          <Card title="Évolution de la valeur totale" className="fill"
                caption="Un point par synchronisation Finary · un saut peut venir d'un changement de périmètre (compte clos), pas d'une performance">
            {data.history.length >= 2
              ? <div className="fill-chart" style={{ minHeight: 240 }}>
                  <Chart option={totalOption(data.history)} fill ariaLabel="Valeur totale à chaque synchronisation" />
                </div>
              : <p className="note">Un seul snapshot : pas encore de courbe.</p>}
          </Card>
        </div>
        <EnvelopeBreakdown envelopes={data.envelopes} positions={data.positions} />
      </section>

      <section className="tiles compact">
        <Tile label="Investi (hors liquidités)" value={eur(invested)}
              delta={`${pct(invested / data.totalValue)} du total`} />
        <Tile label="Plus-value latente" value={eur(pnl)} cls={signCls(pnl)}
              delta={`${pct(cost ? pnl / cost : null, 1, true)} sur prix de revient connu`} />
        <Tile label="Frais des fonds / an" value={eur(data.fees.fundFeesEurPerYear)}
              delta={`TER moyen ${pct(data.fees.weightedTerOnCovered, 2)} · couverture ${pct(data.fees.terCoveragePct, 0)}`} />
        <Tile label="Concentration" value={pct(data.concentration.top1Pct)}
              delta={`top 5 ${pct(data.concentration.top5Pct)} · ${data.concentration.nPositions} lignes`} />
      </section>

      {data.perimeterChanges.note && (
        <Card title="Changement de périmètre"
              caption="À retrancher du Δ avant d'y lire une performance">
          <p className="note">{data.perimeterChanges.note}</p>
          <TableTwin head={['Compte', 'Dernier solde', 'Vu le', 'Statut']}
            rows={data.perimeterChanges.gone.map((g) => [
              g.name ?? g.id, eur(g.lastBalance), g.lastSeen,
              g.closedOn ? `clôturé le ${g.closedOn}` : 'clôture NON déclarée'])}
            summary="Comptes sortis" />
        </Card>)}

      {data.receivables.items.length > 0 && (
        // collapsed by default: a hand-entered estimate, outside the Finary total
        <details className="card more">
          <summary><h2>Créances — hors total Finary</h2>
            <span className="cap">Argent remis qui te reviendra · estimation saisie à la main, hors exposition et performance</span></summary>
          <div className="ghost" style={{ marginTop: 14 }}>
            <table className="tbl">
              <thead><tr><th>Créance</th><th className="n">Versé</th>
                <th className="n">Restitution attendue</th><th className="n">Retenue attendue</th>
                <th>Date</th></tr></thead>
              <tbody>{data.receivables.items.map((i) => (
                <tr key={i.id}>
                  <td>{i.label}<br /><span className="cap">payé le {i.paidOn ?? '—'}</span></td>
                  <td className="n">{eur(i.paid)}</td>
                  <td className="n">{eur(i.expectedRefund)}</td>
                  <td className="n">{eur(i.expectedRetention)}</td>
                  <td>{i.expectedRefundDate ?? 'inconnue'}</td>
                </tr>))}</tbody>
            </table>
            <p className="note">
              Total Finary {eur(data.totalValue)} · avec créances{' '}
              <b>{eur(data.receivables.totalWithReceivables)}</b>
            </p>
          </div>
        </details>)}

      <section id="resume" className="stack" style={SCROLL_MARGIN}>
        <h2 className="section">Résumé du patrimoine</h2>
        <Card wide>
          <Tabs label="Vues du patrimoine" tabs={[
            { id: 'geo', label: 'Vue géographique',
              render: () => <GeoExposure ex={ex} targets={targets['region']} /> },
            { id: 'sector', label: 'Vue sectorielle', render: () => (
              <BarsView caption={`Poche actions, transparisée · GICS · couverture ${pct(ex.coverage.sectorPct, 0)}`}
                        rows={ex.sector} naming={label(SECTOR_LABELS)} total={ex.equityValue}
                        head="Secteur" aria="Secteurs" />) },
            { id: 'asset', label: "Classes d'actifs", render: () => (
              <BarsView caption="Transparisation des fonds · trait = cible"
                        rows={ex.assetClass} naming={label(ASSET_LABELS)} total={ex.totalValue}
                        targets={targets['asset_class']} head="Classe" aria="Classes d'actifs" />) },
          ]} />
        </Card>
      </section>

      <section id="societes" className="stack" style={SCROLL_MARGIN}>
        <LookthroughBlock />
      </section>
    </>
  );
}
