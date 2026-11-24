import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, RefreshCw, TriangleAlert } from 'lucide-react';
import type { SyncResultDto } from '@pfa/contracts';
import { api } from '../api/client';
import { eur } from '../api/format';

const day = (iso: string) => iso.split('-').reverse().join('/');
const needsLogin = (m: string) => /refresh token|oauth|auth|jeton|unauthor|401/i.test(m);

type Phase = { name: 'idle' } | { name: 'confirm' } | { name: 'running' }
  | { name: 'done'; result: SyncResultDto } | { name: 'failed'; message: string };

/**
 * "Synchroniser": asks for confirmation, then runs `pfa sync` on the server — the same command the
 * /snapshot skill runs (Finary read-only). Lives in the top bar, so it is on every page; its state survives
 * navigation. When it succeeds every query is refetched, since the snapshot and the dashboards just changed.
 */
export function SyncButton() {
  const qc = useQueryClient();
  const [phase, setPhase] = useState<Phase>({ name: 'idle' });
  const running = phase.name === 'running';
  const close = () => setPhase({ name: 'idle' });

  async function start() {
    setPhase({ name: 'running' });
    try {
      const result = await api.sync();
      setPhase({ name: 'done', result });
      await qc.invalidateQueries();
    } catch (err) {
      setPhase({ name: 'failed', message: err instanceof Error ? err.message : String(err) });
    }
  }

  return (
    <>
      <button type="button" className="btn" disabled={running} onClick={() => setPhase({ name: 'confirm' })}
              title="Relire les comptes sur Finary et enregistrer un nouveau snapshot">
        <RefreshCw aria-hidden className={running ? 'spin' : undefined} />
        {running ? 'Synchronisation…' : 'Synchroniser'}
      </button>

      {phase.name === 'confirm' && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
          <div className="card modal" role="alertdialog" aria-modal="true" aria-labelledby="sync-title">
            <h2 id="sync-title">Synchroniser avec Finary ?</h2>
            <p className="cap">
              Les comptes seront relus sur Finary (<b>lecture seule</b> : rien n'est modifié chez ta banque ni chez Finary),
              un nouveau snapshot sera enregistré et les pages seront actualisées. Cela peut prendre une minute.
            </p>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={close}>Annuler</button>
              <button type="button" className="btn primary" autoFocus onClick={() => void start()}>
                <RefreshCw aria-hidden /> Synchroniser
              </button>
            </div>
          </div>
        </div>)}

      {phase.name === 'done' && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
          <div className="card modal" role="dialog" aria-modal="true" aria-labelledby="sync-done-title">
            <h2 id="sync-done-title"><Check aria-hidden size={16} /> Synchronisation terminée</h2>
            <p className="note">
              {phase.result.asOf && <>Valorisation au <b>{day(phase.result.asOf)}</b>. </>}
              {phase.result.totalValue !== null && <>Total : <b>{eur(phase.result.totalValue)}</b>. </>}
              {phase.result.reconGap !== null && <>Écart avec le total Finary : {eur(phase.result.reconGap, 2)}.</>}
            </p>
            {phase.result.warnings.map((w) => (
              <p key={w} className="note" role="alert"><TriangleAlert aria-hidden size={14} /> {w}</p>))}
            {phase.result.gapCount !== null && phase.result.gapCount > 0 && (
              <p className="cap">{phase.result.gapCount} ligne{phase.result.gapCount > 1 ? 's' : ''} sans fiche instrument à jour :
                lance <code>/lookup</code> dans Claude Code pour les compléter.</p>)}
            <div className="modal-actions">
              <button type="button" className="btn primary" autoFocus onClick={close}>Fermer</button>
            </div>
          </div>
        </div>)}

      {phase.name === 'failed' && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
          <div className="card modal" role="alertdialog" aria-modal="true" aria-labelledby="sync-failed-title">
            <h2 id="sync-failed-title"><TriangleAlert aria-hidden size={16} /> Synchronisation impossible</h2>
            <p className="note" role="alert">{phase.message}</p>
            {needsLogin(phase.message) && (
              <p className="cap">La connexion à Finary est à refaire : lance <code>python3 -m pfa auth</code> dans un terminal
                (elle ouvre ton navigateur), puis réessaie.</p>)}
            <div className="modal-actions">
              <button type="button" className="btn primary" autoFocus onClick={close}>Fermer</button>
            </div>
          </div>
        </div>)}
    </>
  );
}
