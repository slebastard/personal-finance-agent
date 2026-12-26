import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { EChartsOption } from 'echarts';
import { api } from '../api/client';
import { Figure } from '../components/Delta';
import { CATEGORY_LABELS, FLOW_LABELS, categoryLabel, eur, monthLabel, pct, signCls }
  from '../api/format';
import { Chart } from '../charts/Chart';
import { palette } from '../charts/theme';
import { Card, Segmented, TableTwin, Tile } from '../components/ui';
import { PeriodPicker, resolve, type PeriodState } from '../components/PeriodPicker';
import type { FlowsDto, SubscriptionsDto } from '@pfa/contracts';

/** Income vs spending is a POLARITY, so it takes the good/bad status tokens — always beside a
 *  signed value, never colour alone. Categories use the validated categorical slots. */
/** Keep the year only when the window straddles two, so a 12-month view is not ambiguous. */
function monthTicks(monthKeys: string[]): string[] {
  const years = new Set(monthKeys.map((m) => m.slice(0, 4)));
  return monthKeys.map((m) => {
    const full = monthLabel(m);
    if (years.size === 1) return full.replace(/ \d{4}$/, '');
    return full.replace(/^(\S{3})\S*\s(\d{2})(\d{2})$/, '$1. $3');
  });
}

function trend(monthly: FlowsDto['monthly']): EChartsOption {
  const months = monthTicks(monthly.map((m) => m.month));
  return {
    grid: { left: 56, right: 56, top: 28, bottom: 24 },
    legend: { top: 0 },
    tooltip: {
      trigger: 'axis',
      formatter: (raw: unknown) => {
        const ps = raw as any[];
        const i = ps[0].dataIndex as number;
        const m = monthly[i]!;
        return `<b>${monthLabel(m.month)}</b><br/>`
          + `revenus <b>${eur(m.income)}</b><br/>`
          + `consommation <b>${eur(m.spending)}</b><br/>`
          + `remboursements <b>${eur(m.refund)}</b><br/>`
          + `net <b>${eur(m.net)}</b>`;
      },
    },
    xAxis: { type: 'category', data: months },
    yAxis: { type: 'value', axisLabel: { formatter: (v: number) => eur(v) } },
    series: [
      { name: 'Revenus', type: 'bar', stack: 'flux', barWidth: '55%',
        itemStyle: { color: palette.cat(1), borderRadius: [4, 4, 0, 0] },
        data: monthly.map((m) => m.income) },
      { name: 'Consommation', type: 'bar', stack: 'flux',
        itemStyle: { color: palette.cat(2), borderRadius: [0, 0, 4, 4] },
        data: monthly.map((m) => m.spending) },
      { name: 'Épargne nette', type: 'line', symbolSize: 8, smooth: false,
        lineStyle: { width: 2, color: palette.text() },
        itemStyle: { color: palette.text(),
                     borderColor: palette.surface(), borderWidth: 2 },
        data: monthly.map((m) => m.net) },
    ],
  };
}

const OTHER = '(autres)';
const catName = (c: string) => (c === OTHER ? 'Autres' : categoryLabel(c));

/** Spending per month, stacked by category. Colours follow the category order of the window (biggest
 *  first); the folded remainder is neutral grey. Amounts come negative from the API and are drawn as magnitudes. */
function stackedCategories(by: FlowsDto['monthlyByCategory']): EChartsOption {
  const months = monthTicks(by.rows.map((r) => r.month));
  return {
    grid: { left: 56, right: 16, top: 40, bottom: 24 },
    legend: { type: 'scroll', top: 0 },
    tooltip: {
      trigger: 'axis', axisPointer: { type: 'shadow' },
      formatter: (raw: unknown) => {
        const ps = (raw as any[]).filter((p) => p.value > 0).reverse();
        const total = ps.reduce((s, p) => s + p.value, 0);
        return `<b>${monthLabel(by.rows[ps[0]?.dataIndex ?? 0]!.month)}</b> · ${eur(total)}<br/>`
          + ps.map((p) => `${p.marker} ${p.seriesName} <b>${eur(p.value)}</b>`).join('<br/>');
      },
    },
    xAxis: { type: 'category', data: months },
    yAxis: { type: 'value', axisLabel: { formatter: (v: number) => eur(v) } },
    series: by.categories.map((c, i) => ({
      name: catName(c), type: 'bar' as const, stack: 'depenses', barWidth: '55%',
      itemStyle: { color: c === OTHER ? palette.muted() : palette.cat(i + 1),
                   borderColor: palette.surface(), borderWidth: 1 },
      emphasis: { focus: 'series' as const },
      data: by.rows.map((r) => Math.abs(r.amounts[c] ?? 0)),
    })),
  };
}

export default function Flows() {
  const [period, setPeriod] = useState<PeriodState>({ mode: 'preset', preset: 'last-12' });
  const [detailed, setDetailed] = useState<'off' | 'on'>('off');

  const meta = useQuery({ queryKey: ['meta'], queryFn: api.meta });
  const range = meta.data?.transactionRange ?? null;
  const p = useMemo(() => resolve(period, range), [period, range]);
  const flows = useQuery({ queryKey: ['flows', p], queryFn: () => api.flows(p), enabled: !!meta.data });
  const subs = useQuery({ queryKey: ['subscriptions'], queryFn: api.subscriptions, enabled: !!meta.data });
  const unclassified = useQuery({
    queryKey: ['tx', p, 'unclassified'],
    queryFn: () => api.transactions({ ...p, flow: 'unclassified', limit: '50' }),
    enabled: !!meta.data,
  });

  if (meta.error) return <Card title="Erreur"><p className="note">{String(meta.error)}</p></Card>;
  if (!range) {
    return <Card title="Aucune transaction">
      <p className="note">Lance <code>python3 -m pfa import-transactions &lt;export.csv&gt;</code>.</p>
    </Card>;
  }

  const d = flows.data;
  const q = d?.quality;

  return (
    <>
      <header className="app">
        <div>
          <h1>Flux moyen mensuel net ({d ? `${d.from} → ${d.to}` : '…'})</h1>
          <div className="hero"><Figure text={eur(d?.perMonth.net ?? null)} /></div>
          <div className="sub">
            épargne nette moyenne par mois
            {d && ` · ${eur(d.net)} au total sur ${d.perMonth.months.toLocaleString('fr-FR')} mois`}
          </div>
        </div>
        <div className="sub">Source : export Bankin' · classification locale</div>
      </header>

      <PeriodPicker state={period} onChange={setPeriod} range={range} />

      <div className={`stack${flows.isFetching ? ' loading' : ''}`}>
        <section className="tiles">
          <Tile label="Revenus externes · moyenne / mois" value={eur(d?.perMonth.byNature.income.amount ?? null)}
                delta={d ? `${d.perMonth.byNature.income.count.toLocaleString('fr-FR')} mouvements / mois` : undefined} />
          <Tile label="Consommation · moyenne / mois" value={eur(d?.perMonth.byNature.spending.amount ?? null)}
                delta={d ? `${d.perMonth.byNature.spending.count.toLocaleString('fr-FR')} mouvements / mois` : undefined} />
          <Tile label="Épargne nette · moyenne / mois" value={eur(d?.perMonth.net ?? null)} cls={signCls(d?.perMonth.net)}
                delta={d?.savingsRate !== null && d?.savingsRate !== undefined
                  ? `taux d'épargne ${pct(d.savingsRate)}` : undefined} />
          <Tile label="Qualité des données"
                value={q ? pct(1 - q.unclassifiedAmountPct, 0) : '—'}
                delta={q ? `classé · réconciliation ${q.reconciliationGap === null
                  ? 'hors bornes' : eur(q.reconciliationGap, 2)}` : undefined} />
        </section>

        {q && (q.unclassifiedAmountPct > 0.02 || q.monthsWithSuspiciousIncome.length > 0) && (
          <Card title="À arbitrer" caption="Signalé plutôt que rangé par défaut">
            <p className="note">
              {q.unclassifiedAmountPct > 0.02 && (
                <>{pct(q.unclassifiedAmountPct)} du montant n'est pas classé
                  ({q.unclassifiedCount} transactions) : ces lignes dépassent le seuil de revue et
                  n'ont aucune règle explicite, elles sont donc exclues des totaux plutôt que
                  comptées en consommation. </>)}
              {q.monthsWithSuspiciousIncome.length > 0 && (
                <>Revenu quasi nul sur {q.monthsWithSuspiciousIncome.join(', ')} : deux mois
                  consécutifs sans salaire sont une erreur de classification, pas un fait.</>)}
            </p>
            {unclassified.data && unclassified.data.rows.length > 0 && (
              <table className="tbl" style={{ marginTop: 12 }}>
                <thead><tr><th>Date</th><th>Libellé</th><th>Catégorie Bankin'</th>
                  <th className="n">Montant</th></tr></thead>
                <tbody>{unclassified.data.rows.map((t) => (
                  <tr key={t.id}>
                    <td>{t.date}</td><td>{t.label}</td>
                    <td className="cap">{t.category} / {t.subcategory}</td>
                    <td className={`n ${signCls(t.amount)}`}>{eur(t.amount, 2)}</td>
                  </tr>))}</tbody>
              </table>)}
          </Card>)}

        <section className="grid2">
          <Card title="Tendance mensuelle"
                caption="Revenus et consommation autour de zéro · ligne = épargne nette" wide>
            {d && <Chart option={trend(d.monthly)} height={320} ariaLabel="Tendance mensuelle" />}
            {d && <TableTwin head={['Mois', 'Revenus', 'Consommation', 'Remb.', 'Net']}
              rows={d.monthly.map((m) => [monthLabel(m.month), eur(m.income), eur(m.spending),
                                          eur(m.refund), eur(m.net)])} />}
          </Card>
        </section>

        <section className="grid2">
          <Card title="Dépenses par catégorie"
                caption="Évolution mois par mois · consommation seule, virements internes exclus · les catégories au-delà des 7 plus importantes sont regroupées en « Autres »"
                wide>
            {d && <Chart option={stackedCategories(d.monthlyByCategory)} height={360}
                         ariaLabel="Dépenses mensuelles par catégorie" />}
            <div style={{ margin: '14px 0 10px' }}>
              <Segmented label="Détail du tableau" value={detailed}
                options={[{ value: 'off', label: 'Catégories' },
                          { value: 'on', label: 'Sous-catégories' }]}
                onChange={setDetailed} />
            </div>
            {d && <TableTwin head={['Catégorie', 'Total sur la période', 'Mouvements']}
              rows={d.byCategory.flatMap((c) => [
                [categoryLabel(c.category), eur(c.amount), String(c.count)],
                ...(detailed === 'on'
                  ? c.subcategories.map((s) => [`· ${s.subcategory}`, eur(s.amount), String(s.count)])
                  : [])])} />}
          </Card>
        </section>

        {subs.data && <Subscriptions data={subs.data} />}

        {/* collapsed by default: reference detail, not the daily read */}
        <details className="card more">
          <summary><h2>Détails complémentaires</h2>
            <span className="cap">Flux internes · retenues provisoires · dons · répartition par nature</span></summary>
          <div className="stack" style={{ marginTop: 14 }}>
          <section className="grid2">
            <Card title="Flux internes"
                  caption="Mouvements entre tes propres comptes — ni revenus, ni dépenses">
              {d && <>
                <p className="note">
                  {eur(d.byNature.internal.amount)} sur {d.byNature.internal.count} mouvements.
                  Versements au PEA, à l'assurance-vie, au Livret A, et rapatriements. Les compter
                  comme des dépenses ferait apparaître de l'épargne comme de la consommation.
                </p>
                <FlowTable period={p} flow="internal" />
              </>}
            </Card>
            {d && d.byNature.provisional.count > 0 && (
              <Card title="Retenues provisoires"
                    caption="Argent remis qui reviendra — ni dépense, ni épargne">
                <p className="note">
                  {eur(d.byNature.provisional.amount)} sur {d.byNature.provisional.count} mouvement.
                  Exclu de la consommation et de la capacité d'épargne ; la créance correspondante
                  est suivie dans l'onglet Portefeuille, hors du total Finary.
                </p>
                <FlowTable period={p} flow="provisional" />
              </Card>)}
            {d && d.byNature.gift.count > 0 && (
              <Card title="Dons reçus"
                    caption="Dons familiaux ponctuels — ni revenus, ni épargne du mois">
                <p className="note">
                  {eur(d.byNature.gift.amount)} sur {d.byNature.gift.count} mouvement(s).
                  Exclus des revenus et du taux d'épargne : un don ponctuel ne se répète pas.
                </p>
                <FlowTable period={p} flow="gift" />
              </Card>)}
            <Card title="Répartition par nature" caption="Contrôle de cohérence · moyennes mensuelles">
              {d && <TableTwin summary="Détail" head={['Nature', 'Montant moyen / mois', 'Mouvements / mois']}
                rows={Object.entries(d.perMonth.byNature).map(([k, v]) => [
                  FLOW_LABELS[k] ?? k, eur(v.amount), v.count.toLocaleString('fr-FR')])} />}
              {d && <table className="tbl">
                <tbody>{Object.entries(d.perMonth.byNature).map(([k, v]) => (
                  <tr key={k}><td>{FLOW_LABELS[k] ?? k}</td>
                    <td className={`n ${signCls(v.amount)}`}>{eur(v.amount)}</td>
                    <td className="n cap">{v.count.toLocaleString('fr-FR')}</td></tr>))}</tbody>
              </table>}
            </Card>
          </section>
          </div>
        </details>
      </div>
    </>
  );
}

const day = (iso: string) => iso.split('-').reverse().join('/');

/** Recurring subscriptions, detected over the whole history (independent of the period picker). */
function Subscriptions({ data }: { data: SubscriptionsDto }) {
  const active = data.subscriptions.filter((s) => s.status === 'active');
  const stopped = data.subscriptions.filter((s) => s.status === 'stopped');
  const flags = (s: SubscriptionsDto['subscriptions'][number]) => (
    <>
      {s.isNew && <span className="pill warn">nouveau</span>}
      {s.previousAmount !== null && (
        <span className="pill warn">prix modifié : {eur(s.previousAmount, 2)} → {eur(s.amount, 2)}</span>)}
    </>);
  const table = (rows: typeof active, ghost = false) => (
    <div style={{ overflowX: 'auto' }} className={ghost ? 'ghost' : undefined}>
      <table className="tbl">
        <thead><tr><th>Libellé bancaire</th><th>Rythme</th><th className="n">Dernier prélèvement</th>
          <th className="n">Coût / mois</th><th>Depuis</th><th>Dernier</th><th className="n">Prélèv.</th></tr></thead>
        <tbody>{rows.map((s) => (
          <tr key={`${s.label}|${s.firstSeen}`}>
            <td>{s.label}{flags(s)}<br />
              <span className="cap">{s.category ? categoryLabel(s.category) : '—'}
                {s.subcategory ? ` · ${s.subcategory}` : ''}</span></td>
            <td>{s.cadence === 'monthly' ? 'mensuel' : 'annuel'}</td>
            <td className="n">{eur(Math.abs(s.amount), 2)}</td>
            <td className="n">{eur(s.monthlyCost, 2)}</td>
            <td>{day(s.firstSeen)}</td><td>{day(s.lastSeen)}</td>
            <td className="n">{s.occurrences}</td>
          </tr>))}</tbody>
      </table>
    </div>);
  return (
    <details className="card more" style={{ gridColumn: '1 / -1' }}>
      <summary>
        <h2>Abonnements récurrents</h2>
        <span className="cap"> · {data.activeCount} actif{data.activeCount > 1 ? 's' : ''} · {eur(data.activeMonthlyCost, 2)} / mois</span>
      </summary>
      <p className="cap" style={{ marginTop: 8 }}>Détectés sur tout l'historique : même libellé bancaire, montant stable, rythme mensuel ou annuel. Heuristique — des candidats à confirmer un par un, pas un verdict.</p>
      {data.subscriptions.length === 0
        ? <p className="note">Aucun abonnement détecté.</p>
        : <>
          <p className="note">
            <b>{data.activeCount} abonnement{data.activeCount > 1 ? 's' : ''} actif{data.activeCount > 1 ? 's' : ''}</b>
            {' '}· <b>{eur(data.activeMonthlyCost, 2)}</b> par mois au dernier prix constaté (au {day(data.asOf)}).
            Vérifie que chacun est voulu ; un montant ou un libellé qui change est signalé.
          </p>
          {table(active)}
          {stopped.length > 0 && (
            <>
              <h3 style={{ margin: '18px 0 4px', fontSize: 14, fontWeight: 500 }}>
                Probablement arrêtés ({stopped.length})</h3>
              <p className="cap">Plus de prélèvement depuis plus d'un cycle : confirme la résiliation, ou repère
                un changement de libellé (le même service peut réapparaître sous un autre nom ci-dessus).</p>
              {table(stopped, true)}
            </>)}
        </>}
    </details>);
}

function FlowTable({ period, flow }: { period: ReturnType<typeof resolve>; flow: string }) {
  const { data } = useQuery({
    queryKey: ['tx', period, flow],
    queryFn: () => api.transactions({ ...period, flow, limit: '50' }),
  });
  if (!data?.rows.length) return null;
  return (
    <table className="tbl" style={{ marginTop: 12 }}>
      <thead><tr><th>Date</th><th>Libellé</th><th className="n">Montant</th></tr></thead>
      <tbody>{data.rows.map((t) => (
        <tr key={t.id}>
          <td>{t.date}</td>
          <td>{t.label}<br /><span className="cap">règle : {t.ruleId ?? '—'}</span></td>
          <td className={`n ${signCls(t.amount)}`}>{eur(t.amount, 2)}</td>
        </tr>))}</tbody>
    </table>
  );
}
