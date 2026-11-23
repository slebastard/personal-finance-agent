import { TriangleAlert } from 'lucide-react';
import type { VariationCell } from '@pfa/contracts';
import { pct, signCls } from '../api/format';

const day = (iso: string) => iso.split('-').reverse().join('/');

/**
 * One variation cell of the lines table. Colour is never the only signal (the sign is printed).
 * A figure that is an ESTIMATE (no price history for the line, so interpolated between two
 * synchronisations) carries a warning icon whose hover text says so — native `title`, because the
 * table scrolls horizontally and would clip a custom popover.
 */
export function Variation({ cell }: { cell: VariationCell | null | undefined }) {
  if (!cell) {
    return <td className="n" title="Pas assez d'historique : la date visée précède la première donnée connue.">—</td>;
  }
  const [a, b] = cell.points;
  if (cell.source === 'api') {
    return (
      <td className={`n ${signCls(cell.pct)}`}
          title={`Cours justETF du ${day(a)} au ${day(b)} (hors dividendes).`}>
        {pct(cell.pct, 1, true)}
      </td>
    );
  }
  const why = `Estimation : pas d'historique de cours pour cette ligne. Valeur interpolée entre les `
    + `synchronisations du ${day(a)} et du ${day(b)}`
    + `${a === b ? ' (même date)' : ''}, sur le cours unitaire (ou le montant pour les lignes sans cours).`;
  return (
    <td className={`n ${signCls(cell.pct)}`} title={why}>
      <TriangleAlert aria-label={why} role="img"
                     style={{ width: 12, height: 12, marginRight: 4, verticalAlign: '-1px', color: 'var(--muted)' }} />
      {pct(cell.pct, 1, true)}
    </td>
  );
}
