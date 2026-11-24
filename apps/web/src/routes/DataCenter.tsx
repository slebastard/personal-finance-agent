import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, Lock, Check } from 'lucide-react';
import { api } from '../api/client';
import { eur } from '../api/format';
import { Card } from '../components/ui';

/** The File System Access API (Chromium): lets the user pick WHERE the export goes. Other browsers
 *  fall back to a normal download, handled by the browser's own download settings. */
interface SaveHandle { name: string; createWritable(): Promise<{ write(b: Blob): Promise<void>; close(): Promise<void> }>;
                       remove?: () => Promise<void> }
declare global {
  interface Window {
    showSaveFilePicker?: (o: { suggestedName?: string;
      types?: { description: string; accept: Record<string, string[]> }[] }) => Promise<SaveHandle>;
  }
}

const MIN_LEN = 10;
const two = (n: number) => String(n).padStart(2, '0');
const defaultName = (d = new Date()) =>
  `pfa-export-${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}.zip.enc`;
const when = (iso: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso.replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? iso
    : d.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
};
const day = (iso: string) => iso.split('-').reverse().join('/');

function ExportDialog({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [includeRaw, setIncludeRaw] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const problem = pw.length > 0 && pw.length < MIN_LEN ? `${MIN_LEN} caractères minimum`
    : pw2.length > 0 && pw !== pw2 ? 'les deux saisies diffèrent' : null;
  const ready = pw.length >= MIN_LEN && pw === pw2 && !busy;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    let handle: SaveHandle | undefined;
    try {
      // The file picker must be the FIRST await: it needs the user's click to still be "fresh".
      if (window.showSaveFilePicker) {
        try {
          handle = await window.showSaveFilePicker({
            suggestedName: defaultName(),
            types: [{ description: 'Archive chiffrée', accept: { 'application/octet-stream': ['.enc'] } }],
          });
        } catch (err) {
          if ((err as DOMException).name === 'AbortError') { setBusy(false); return; }   // cancelled: no export
          throw err;
        }
      }
      const { blob, filename } = await api.exportData(pw, includeRaw);
      const kb = Math.round(blob.size / 1024);
      if (handle) {
        const w = await handle.createWritable();
        await w.write(blob);
        await w.close();
        onDone(`Export chiffré enregistré : ${handle.name} (${kb} Ko).`);
      } else {
        const url = URL.createObjectURL(blob);
        const a = Object.assign(document.createElement('a'), { href: url, download: filename });
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        onDone(`Export chiffré téléchargé : ${filename} (${kb} Ko), dans le dossier de téléchargement de ton navigateur.`);
      }
      setPw(''); setPw2('');
    } catch (err) {
      void handle?.remove?.().catch(() => undefined);            // do not leave an empty file behind
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <form className="card modal" role="dialog" aria-modal="true" aria-labelledby="export-title" onSubmit={submit}>
        <h2 id="export-title">Exporter mes données</h2>
        <p className="cap">
          L'archive est chiffrée (AES-256) avec ce mot de passe. <b>Il n'existe aucun moyen de le retrouver</b> :
          sans lui, l'export est illisible.
        </p>
        <label className="field">Mot de passe
          <input type="password" autoComplete="new-password" value={pw} autoFocus
                 onChange={(e) => setPw(e.target.value)} disabled={busy} />
        </label>
        <label className="field">Confirmer le mot de passe
          <input type="password" autoComplete="new-password" value={pw2}
                 onChange={(e) => setPw2(e.target.value)} disabled={busy} />
        </label>
        <label className="check">
          <input type="checkbox" checked={includeRaw} onChange={(e) => setIncludeRaw(e.target.checked)} disabled={busy} />
          Inclure les réponses brutes de Finary (archive plus volumineuse, utile comme preuve de provenance)
        </label>
        {problem && <p className="cap" role="alert">{problem}</p>}
        {error && <p className="note" role="alert">Export impossible : {error}</p>}
        <p className="cap">
          {window.showSaveFilePicker
            ? 'Un explorateur de fichiers s\'ouvre pour choisir l\'emplacement.'
            : 'Ton navigateur ne propose pas de choisir l\'emplacement : le fichier ira dans ton dossier de téléchargement.'}
        </p>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Annuler</button>
          <button type="submit" className="btn primary" disabled={!ready}>
            <Download aria-hidden /> {busy ? 'Export en cours…' : 'Exporter'}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function DataCenter() {
  const snaps = useQuery({ queryKey: ['snapshots'], queryFn: api.snapshots });
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <>
      <header className="app">
        <div>
          <h1>Centre de données</h1>
          <div className="sub">Export chiffré de tes données et snapshots disponibles</div>
        </div>
        <div className="sub">Les données restent sur cette machine</div>
      </header>

      <Card title="Exporter mes données"
            caption="Toutes tes données (profil, snapshots, transactions, journal, historiques de cours…) dans une seule archive chiffrée par mot de passe. Les secrets (jetons, clés) n'en font jamais partie.">
        <button ref={opener} type="button" className="btn primary" onClick={() => { setDone(null); setOpen(true); }}>
          <Lock aria-hidden /> Exporter…
        </button>
        {done && <p className="note" role="status" style={{ marginTop: 12 }}><Check aria-hidden size={14} /> {done}</p>}
        <p className="cap" style={{ marginTop: 12, marginBottom: 0 }}>
          Pour restaurer sur une machine : <code>python3 -m pfa import-data &lt;archive&gt;.zip.enc</code> — le mot de passe est demandé.
        </p>
      </Card>

      {open && <ExportDialog onClose={() => { setOpen(false); opener.current?.focus(); }}
                             onDone={(m) => { setDone(m); setOpen(false); opener.current?.focus(); }} />}

      <Card title="Snapshots disponibles"
            caption={snaps.data ? `${snaps.data.length} snapshots · du plus récent au plus ancien` : undefined} wide>
        {snaps.error && <p className="note">{String(snaps.error)}</p>}
        {snaps.data && snaps.data.length === 0 && (
          <p className="note">Aucun snapshot : lance <code>python3 -m pfa sync</code>.</p>)}
        {snaps.data && snaps.data.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table className="tbl">
              <thead><tr>
                <th>Valorisation au</th><th className="n">Total</th><th className="n">Comptes</th>
                <th className="n">Lignes</th><th>Source</th><th>Synchronisé le</th>
                <th className="n" title="Total reconstitué moins le total annoncé par Finary">Écart de réconciliation</th>
                <th title="Réponses brutes de l'API conservées dans data/raw/">Données brutes</th>
              </tr></thead>
              <tbody>{snaps.data.map((s) => (
                <tr key={s.asOf}>
                  <td>{day(s.asOf)}
                    {s.runStatus && s.runStatus !== 'ok' && s.runStatus !== 'imported' && (
                      <span className="pill warn">{s.runStatus}</span>)}</td>
                  <td className="n">{eur(s.totalValue)}</td>
                  <td className="n">{s.accounts}</td>
                  <td className="n">{s.holdings}</td>
                  <td>{s.source ?? '—'}{s.transport ? <><br /><span className="cap">{s.transport}</span></> : null}</td>
                  <td>{when(s.syncedAt)}</td>
                  <td className="n">{s.reconGap === null ? '—' : eur(s.reconGap, 2)}</td>
                  <td>{s.rawArchived ? 'conservées' : '—'}</td>
                </tr>))}</tbody>
            </table>
          </div>)}
      </Card>
    </>
  );
}
