import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Lock, Check, Upload } from 'lucide-react';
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
/** First bytes of every encrypted export (pfa/crypto.py). Checked here so a wrong file is refused before any password prompt. */
const MAGIC = 'PFAENC1\n';
async function isEncryptedExport(file: File): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, MAGIC.length).arrayBuffer());
  return head.length === MAGIC.length && [...head].every((b, i) => b === MAGIC.charCodeAt(i));
}
const size = (b: number) => (b >= 1 << 20 ? `${(b / (1 << 20)).toFixed(1)} Mo` : `${Math.round(b / 1024)} Ko`);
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

function ImportDialog({ file, onClose, onDone }:
  { file: File; onClose: () => void; onDone: (msg: string) => void }) {
  const qc = useQueryClient();
  const [pw, setPw] = useState('');
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; conflict: boolean } | null>(null);
  const ready = pw.length >= MIN_LEN && !busy;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.importData(file, pw, overwrite);
      setPw('');
      await qc.invalidateQueries();                           // the whole database was rebuilt: refetch everything
      onDone(`Import terminé : ${r.new} fichier${r.new > 1 ? 's' : ''} ajouté${r.new > 1 ? 's' : ''}, ${r.replaced} remplacé${r.replaced > 1 ? 's' : ''}, `
        + `${r.identical} déjà à jour — base reconstruite.`
        + (r.backup ? ` Anciennes versions sauvegardées dans ${r.backup}.` : ''));
    } catch (err) {
      setError({ message: err instanceof Error ? err.message : String(err),
                 conflict: (err as { code?: string }).code === 'IMPORT_CONFLICT' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <form className="card modal" role="dialog" aria-modal="true" aria-labelledby="import-title" onSubmit={submit}>
        <h2 id="import-title">Importer un export chiffré</h2>
        <p className="cap"><b>{file.name}</b> · {size(file.size)} — export chiffré reconnu. Saisis son mot de passe pour le déchiffrer.</p>
        <label className="field">Mot de passe de l'export
          <input type="password" autoComplete="current-password" value={pw} autoFocus
                 onChange={(e) => setPw(e.target.value)} disabled={busy} />
        </label>
        <label className="check">
          <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} disabled={busy} />
          Remplacer les fichiers existants qui diffèrent (les anciennes versions sont sauvegardées dans data/.import-backup-…)
        </label>
        {error && (
          <p className="note" role="alert">
            {error.conflict
              ? <>{error.message.replace(/ Relance avec --overwrite.*$/, '')} Coche « Remplacer les fichiers existants » pour les écraser.</>
              : <>Import impossible : {error.message}</>}
          </p>)}
        <p className="cap">
          L'import reconstruit la base à partir des fichiers de l'export : ça peut prendre quelques secondes.
          Les secrets (jetons Finary, clés) ne font pas partie des exports et ne sont pas touchés.
        </p>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Annuler</button>
          <button type="submit" className="btn primary" disabled={!ready}>
            <Upload aria-hidden /> {busy ? 'Import en cours…' : 'Déchiffrer et importer'}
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
  const picker = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<File | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [importDone, setImportDone] = useState<string | null>(null);

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';                                     // choosing the same file again must re-trigger
    if (!file) return;
    setImportDone(null);
    setRefusal(null);
    if (!(await isEncryptedExport(file))) {
      setRefusal(`« ${file.name} » n'est pas un export chiffré de cette application : import refusé.`);
      return;
    }
    setChosen(file);
  }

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

      <Card title="Importer des données"
            caption="Restaure tes données depuis un export chiffré (cette machine ou une autre). Un explorateur de fichiers s'ouvre ; le fichier doit être un export chiffré de cette application, puis le mot de passe est demandé.">
        <input ref={picker} type="file" hidden onChange={onPick} aria-label="Choisir un export chiffré" />
        <button type="button" className="btn" onClick={() => picker.current?.click()}>
          <Upload aria-hidden /> Importer…
        </button>
        {refusal && <p className="note" role="alert" style={{ marginTop: 12 }}>{refusal}</p>}
        {importDone && <p className="note" role="status" style={{ marginTop: 12 }}><Check aria-hidden size={14} /> {importDone}</p>}
      </Card>

      {chosen && <ImportDialog file={chosen} onClose={() => setChosen(null)}
                               onDone={(m) => { setImportDone(m); setChosen(null); }} />}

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
