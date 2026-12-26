import { useCallback, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import { ENVELOPE_LABELS } from '../api/format';
import { Chart } from '../charts/Chart';
import { indexOption, syncedOption } from '../charts/timeseries';
import { Card } from '../components/ui';
import { CorrelationView } from '../components/CorrelationView';
import { Tabs } from '../components/Tabs';
import { PositionsTable } from '../components/PositionsTable';
import { SplitPane } from '../components/SplitPane';
import type { PositionDto } from '@pfa/contracts';

/**
 * Line-by-line detail, split in two vertically: the table on the upper two thirds, the price curves
 * of the listed lines on the lower third. The table drives the chart: hovering a row emphasises its
 * curve, and the envelope filter / search decide which curves are drawn.
 */
export default function Lines() {
  const { data, isLoading, error } = useQuery({ queryKey: ['report'], queryFn: () => api.report() });
  const [hover, setHover] = useState<string | null>(null);
  const [visible, setVisible] = useState<Set<string> | null>(null);   // null until the table reports
  const onVisible = useCallback((rows: PositionDto[]) =>
    setVisible(new Set(rows.flatMap((r) => (r.isin ? [r.isin] : [])))), []);

  if (error) return <Card title="Erreur"><p className="note">{String(error)}</p></Card>;
  if (!data) return <p className="cap">{isLoading ? 'Chargement…' : null}</p>;

  // an API built before the time series existed has no `timeseries`: degrade, don't blank the page
  const ts = data.timeseries ?? { baseDate: '', market: [], synced: [] };
  const shown = visible ? ts.market.filter((m) => visible.has(m.isin)) : ts.market;

  const evolution = (
    <>
      <p className="cap" style={{ margin: 0 }}>
        {ts.market.length === 0 ? 'Aucune ligne n\'a d\'historique de cours.'
          : `Évolution des lignes cotées · base 100 au ${ts.baseDate} · cours justETF (dividendes exclus) · ${shown.length} sur ${ts.market.length} lignes tracées`}
      </p>
      {shown.length > 0
        ? <div className="fill-chart" style={{ minHeight: 340 }}>
            <Chart option={indexOption(shown, ts.market)} fill highlightId={hover}
                   ariaLabel="Évolution des lignes cotées, base 100" />
          </div>
        : ts.market.length > 0 && <p className="note">Aucune ligne cotée dans cette sélection.</p>}
      {ts.market.some((m) => m.baseDateUsed !== ts.baseDate) && (
        <p className="cap" style={{ margin: 0 }}>Historique plus court que la base : {ts.market
          .filter((m) => m.baseDateUsed !== ts.baseDate)
          .map((m) => `${m.name} (base 100 au ${m.baseDateUsed})`).join(', ')}.</p>)}

      {ts.synced.length > 0 && (
        // collapsed by default: it overlaps the curves above for most lines
        <details className="more sync-details">
          <summary><h2>Évolution aux synchronisations</h2>
            <span className="cap">Lignes sans cours via API (fonds, liquidités, fonds en euros) · valeur en euros, un point par synchronisation — achats et retraits inclus</span></summary>
          <div className="stack" style={{ marginTop: 14 }}>
            {ts.synced.map((l) => (
              <div key={`${l.accountId}|${l.key}`}>
                <div className="cap" style={{ marginBottom: 2 }}>
                  <b>{l.name}</b> · {ENVELOPE_LABELS[l.envelope] ?? l.envelope}</div>
                <Chart option={syncedOption(l.points)} height={130} ariaLabel={`Valeur de ${l.name}`} />
              </div>))}
          </div>
        </details>)}
    </>);

  const curves = (
    <Card className="fill">
      <Tabs fill label="Vues graphiques" tabs={[
        { id: 'evolution', label: 'Évolution', render: () => evolution },
        { id: 'correlation', label: 'Corrélations', render: () => data.correlation
          ? <CorrelationView corr={data.correlation} tableVisible={visible} />
          : <p className="note">Corrélations indisponibles : relancez le serveur (version trop ancienne).</p> },
      ]} />
    </Card>);

  const table = (
    <Card className="fill"
          caption="Survolez une ligne pour la repérer sur les graphes · variations : cours justETF, ou ⚠ estimation interpolée entre synchronisations">
      <PositionsTable positions={data.positions} fill onHover={setHover} onVisible={onVisible} />
    </Card>);

  return (
    <SplitPane storageKey="pfa.lines.split" initial={0.32} min={0.2} label="Largeur des graphes et du tableau"
               left={curves} right={table} />
  );
}
