import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiClient } from '../services/apiClient.js';
import { followCompanyImport } from '../services/companyImportProgress.js';
import { IMPORT_FIELDS, createImportMapping } from '../services/companyImportMapping.js';
import { autoMapUpload } from '../services/companyImportAutoMap.js';
import { readable } from '../components/feed/FeedResults.jsx';
import { formatCount } from '../dashboard/dashboardModels.js';
import { PageHeader } from '../components/ui/Layout.jsx';
import { DocIcon, FolderIcon } from '../components/icons.jsx';
import { useWorkspace } from '../workspace/WorkspaceProvider.jsx';
import './feedReview.css';
import './companyImports.css';

const message = (e) => e?.status === 401
  ? 'Your session has expired. Sign in again, then open Import Transactions to continue viewing the saved import. Server processing is not cancelled.'
  : e?.status === 409
  ? 'A transaction reference in this file already exists with different data. Nothing was imported.'
  : e?.status === 422 ? `${e.message || 'The file could not be validated.'}`
    : e?.message || 'The import service is unavailable. Try again.';
const browserTimeZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } };
const STAGES = Object.freeze({
  uploading: 'Uploading file…', mapping: 'Matching columns…', checking: 'Checking every row…',
  importing: 'Importing…', processing: 'Analyzing transactions…', opening: 'Opening Dashboard…',
});
const issueText = (issue) => `Row ${issue.row}: ${issue.reasons.map((r) => `${IMPORT_FIELDS[r.field] || readable(r.field)} ${readable(r.code)}`).join('; ')}`;

// Import Transactions: choose a file, Upload & Analyze. Known columns are
// mapped automatically (saved mappings first, then common column names); the
// backend validates every row; when processing finishes the file becomes the
// active data source and the Dashboard opens. Column mapping appears only when
// the system cannot safely continue on its own.
export default function CompanyImports() {
  const navigate = useNavigate();
  const { selectUploaded } = useWorkspace();
  const [available, setAvailable] = useState(null);
  const [limits, setLimits] = useState(null);
  const [sources, setSources] = useState([]);
  const [source, setSource] = useState('');
  const [file, setFile] = useState(null);
  const [upload, setUpload] = useState(null);
  const [mapping, setMapping] = useState(null);
  const [stage, setStage] = useState('');
  const [progress, setProgress] = useState(null);
  const [attention, setAttention] = useState(null);
  const [reviewing, setReviewing] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const run = useRef(0);
  const followController = useRef(null);
  const [history, setHistory] = useState([]);
  const [historyError, setHistoryError] = useState('');
  const [historyRetry, setHistoryRetry] = useState(0);
  const [connected, setConnected] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    setAvailable(null); setError('');
    (async () => {
      try {
        const capability = await apiClient.get('/company-imports/capabilities', { signal: controller.signal });
        if (controller.signal.aborted) return;
        setLimits({ rows: capability.max_rows, bytes: capability.max_bytes });
        if (!capability.enabled) { setAvailable(false); return; }
        const result = await apiClient.get('/company-imports/sources', { signal: controller.signal });
        if (!controller.signal.aborted) { setSources(result.items); setSource(result.items[0]?.id || ''); setAvailable(true); }
      } catch (e) { if (!controller.signal.aborted) { setAvailable(null); setError(message(e)); } }
    })();
    return () => { controller.abort(); };
  }, [retry]);
  useEffect(() => () => { run.current += 1; followController.current?.abort(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    setHistory([]); setHistoryError('');
    if (available && source) apiClient.get('/company-imports/history', { query: { source_id: source }, signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setHistory(value.items.filter(item => item.confirmed_at)); })
      .catch(e => { if (!controller.signal.aborted) setHistoryError(message(e)); });
    return () => controller.abort();
  }, [available, source, historyRetry]);

  const busy = Boolean(stage);
  const reset = () => { followController.current?.abort(); run.current += 1; setConnected(true); setUpload(null); setMapping(null); setStage(''); setProgress(null); setAttention(null); setReviewing(false); setError(''); };

  // Validate → import → follow processing → make the file active → Dashboard.
  async function analyze(currentUpload, proposed) {
    const id = run.current;
    const alive = () => run.current === id;
    setAttention(null); setError('');
    // Identities from this file belong to this source's own identity systems.
    const settings = { ...proposed.settings,
      actorNamespace: proposed.settings.actorNamespace || (proposed.columns.created_by || proposed.columns.approved_by ? `${source}:file-actors` : ''),
      vendorNamespace: proposed.settings.vendorNamespace || (proposed.columns.vendor_id ? `${source}:file-vendors` : '') };
    try {
      setStage('checking');
      const preview = await apiClient.post(`/company-imports/${currentUpload.id}/preview`, {
        source_id: source, identity_column: proposed.identity, mapping: createImportMapping(proposed.columns, settings),
      });
      if (!alive()) return;
      if (preview.counts.REJECTED > 0 || preview.conflicts > 0) {
        setStage(''); setAttention({
          title: preview.conflicts > 0 ? 'Some references already exist with different data' : `${formatCount(preview.counts.REJECTED)} rows need a different mapping`,
          detail: preview.conflicts > 0 ? `File rows ${preview.conflict_rows.slice(0, 10).join(', ')}` : preview.issues.slice(0, 3).map(issueText).join(' · '),
          canReview: true,
        });
        return;
      }
      setStage('importing');
      await apiClient.post(`/company-imports/${currentUpload.id}/confirm`, { source_id: source, revision: preview.revision, profile_name: null });
      if (!alive()) return;
      await followProcessing(currentUpload, id);
    } catch (e) {
      if (alive()) { setStage(''); setError(message(e)); }
    }
  }

  async function followProcessing(currentUpload, id) {
    followController.current?.abort();
    const controller = new AbortController(); followController.current = controller;
    setStage('processing');
    try {
      const value = await followCompanyImport({ client: apiClient, batchId: currentUpload.id, sourceId: source,
        signal: controller.signal, onProgress: value => { if (run.current === id) setProgress(value); },
        onConnection: value => { if (run.current === id) setConnected(value); } });
      if (run.current !== id) return;
      if (!value.completed || value.blocked || value.rejected) {
        setStage(''); setAttention({ title: 'Import processing finished with rows requiring attention',
          detail: `${formatCount(value.completed)} completed · ${formatCount(value.blocked ?? 0)} blocked · ${formatCount(value.rejected ?? 0)} rejected`, canReview: false });
        return;
      }
      setStage('opening'); selectUploaded(source);
      navigate('/', { state: { importedSource: source } });
    } catch (e) {
      if (run.current === id && !controller.signal.aborted) { setStage(''); setError(message(e)); }
    }
  }

  function resumeImport(item) {
    reset();
    const saved = { id: item.id, filename: item.filename, total: (item.inserted ?? 0) + (item.duplicates ?? 0) };
    setUpload(saved);
    void followProcessing(saved, run.current);
  }

  async function uploadAndAnalyze() {
    if (!file || !source) return;
    reset();
    const id = run.current;
    setStage('uploading');
    try {
      const value = await apiClient.postRaw('/company-imports/uploads', file, {
        query: { source_id: source, filename: file.name }, headers: { 'Content-Type': 'application/octet-stream' },
      });
      if (run.current !== id) return;
      setUpload(value);
      setStage('mapping');
      const history = await apiClient.get('/company-imports/history', { query: { source_id: source } }).catch(() => ({ profiles: [] }));
      if (run.current !== id) return;
      const proposed = autoMapUpload(value, { profiles: history?.profiles ?? [], sourceId: source, timeZone: browserTimeZone() });
      setMapping(proposed);
      if (!proposed.ready) {
        setStage(''); setAttention({ title: 'Column mapping needs your review', detail: proposed.reason, canReview: true });
        return;
      }
      await analyze(value, proposed);
    } catch (e) {
      if (run.current === id) { setStage(''); setError(message(e)); }
    }
  }

  const percent = progress?.total > 0 && progress.completed != null ? Math.round((progress.completed / progress.total) * 100) : null;
  const mib = limits?.bytes ? Math.round(limits.bytes / (1024 * 1024)) : null;

  return <div className="page company-imports import-simple">
    <PageHeader title="Import Transactions" description="Upload a CSV or Excel file. The results open on your Dashboard." />
    {available === null ? (error
      ? <div className="import-card" role="alert"><p>{error}</p><button type="button" className="btn btn-secondary" onClick={() => setRetry((n) => n + 1)}>Try again</button></div>
      : <div className="import-card"><p role="status" className="muted">Checking import availability…</p></div>)
      : !available ? <div className="import-card"><p>Transaction imports are not enabled for this environment. Contact your administrator.</p></div>
        : !sources.length ? <div className="import-card"><p>No company source is assigned to you yet. A system operator must register one first.</p></div>
          : <section className="import-card" aria-label="Import transactions">
            {sources.length > 1 && <label className="import-source">Company
              <select className="input" value={source} disabled={busy} onChange={(e) => { setSource(e.target.value); reset(); }}>
                {sources.map((s) => <option key={s.id} value={s.id}>{s.id}</option>)}
              </select></label>}
            <label className={`import-drop${file ? ' has-file' : ''}${busy ? ' is-disabled' : ''}`}>
              <input type="file" accept=".csv,.xlsx" disabled={busy} onChange={(e) => {
                const selected = e.target.files[0] || null; reset();
                if (selected && limits?.bytes && selected.size > limits.bytes) { setError(`Choose a file no larger than ${mib} MiB.`); setFile(null); }
                else setFile(selected);
              }} />
              <span className="import-drop-icon" aria-hidden="true">{file ? <DocIcon width={22} height={22} /> : <FolderIcon width={22} height={22} />}</span>
              <span className="import-drop-text">
                <strong>{file ? file.name : 'Choose CSV or XLSX file'}</strong>
                <small>{file ? `${formatCount(Math.max(1, Math.round(file.size / 1024)))} KB · click to change` : 'CSV or Excel workbook'}</small>
              </span>
            </label>
            <div className="import-actions">
              <button type="button" className="btn btn-primary import-go" disabled={!file || busy} onClick={uploadAndAnalyze}>
                {busy ? STAGES[stage] : 'Upload & Analyze'}
              </button>
              {attention?.canReview && mapping && !reviewing && <button type="button" className="btn btn-secondary" onClick={() => setReviewing(true)}>Review mapping</button>}
            </div>
            {busy && <div className="import-status" role="status" aria-live="polite">
              <span>{STAGES[stage]}{stage === 'processing' && progress?.total ? ` ${formatCount(progress.completed)} of ${formatCount(progress.total)}` : ''}</span>
              <progress max={100} value={stage === 'processing' && percent !== null ? percent : undefined} aria-label="Import progress" />
              {!connected && <small>Connection interrupted. Server processing continues; reconnecting to the saved import…</small>}
              <small>You can return to Import Transactions to view this saved import. Leaving this page does not cancel server processing.</small>
              {upload && <small className="muted">{upload.filename} · {formatCount(upload.total)} rows{mapping?.origin === 'saved' ? ` · saved mapping “${mapping.profileName}”` : ''}</small>}
            </div>}
            {history.length > 0 && <section className="import-saved" aria-label="Saved imports">
              <h2>Saved imports</h2>
              {history.slice(0, 5).map(item => <div key={item.id} className="import-actions">
                <span>{item.filename} · {formatCount((item.inserted ?? 0) + (item.duplicates ?? 0))} rows</span>
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => resumeImport(item)}>View import progress</button>
              </div>)}
            </section>}
            {historyError && <div role="alert"><p>{historyError}</p><button type="button" className="btn btn-secondary" onClick={() => setHistoryRetry(n => n + 1)}>Reload saved imports</button></div>}
            {error && <p className="import-error" role="alert">{error}</p>}
            {attention && <div className="import-attention" role="alert"><strong>{attention.title}</strong>{attention.detail && <p>{attention.detail}</p>}</div>}
            {reviewing && mapping && upload && <MappingReview upload={upload} mapping={mapping} busy={busy}
              onChange={setMapping} onSubmit={() => analyze(upload, mapping)} />}
          </section>}
  </div>;
}

// Shown only when automatic mapping cannot safely continue.
function MappingReview({ upload, mapping, busy, onChange, onSubmit }) {
  const set = (patch) => onChange({ ...mapping, ...patch });
  const options = <><option value="">Not in this file</option>{upload.columns.map((c) => <option key={c} value={c}>{c}</option>)}</>;
  const settings = mapping.settings;
  const setSetting = (key, value) => set({ settings: { ...settings, [key]: value } });
  return <form className="import-review" aria-label="Review mapping" onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
    <h2>Review mapping</h2>
    <p className="muted">Match the columns in {upload.filename} to system fields. Unmatched fields are optional; they limit which controls can run.</p>
    <div className="import-review-grid">
      <label>Transaction reference <small>(required)</small><select className="input" required value={mapping.identity} onChange={(e) => set({ identity: e.target.value })}>{options}</select></label>
      {Object.entries(IMPORT_FIELDS).map(([key, label]) => <label key={key}>{label}
        <select className="input" aria-label={`Source column for ${label}`} value={mapping.columns[key] || ''} onChange={(e) => set({ columns: { ...mapping.columns, [key]: e.target.value } })}>{options}</select></label>)}
    </div>
    <details className="import-formats"><summary>Formats</summary><div className="import-review-grid">
      <label>Date format<select className="input" value={settings.timeFormat} onChange={(e) => setSetting('timeFormat', e.target.value)}>
        <option value="iso8601">ISO date and time (2026-01-31T14:05:00)</option><option value="%Y-%m-%d %H:%M:%S">2026-01-31 14:05:00</option>
        <option value="%Y-%m-%d %H:%M">2026-01-31 14:05</option><option value="%Y-%m-%d">Date only: 2026-01-31</option>
        <option value="%m/%d/%Y">Date only: 01/31/2026</option><option value="%d/%m/%Y">Date only: 31/01/2026</option>
      </select></label>
      <label>Time zone for times without one<input className="input" value={settings.timezone || ''} placeholder="e.g. Asia/Riyadh" maxLength={64} onChange={(e) => setSetting('timezone', e.target.value)} /></label>
      <label>Decimal separator<select className="input" value={settings.decimal} onChange={(e) => setSetting('decimal', e.target.value)}><option value=".">Period (123.45)</option><option value=",">Comma (123,45)</option></select></label>
      <label>Thousands separator<select className="input" value={settings.thousands} onChange={(e) => setSetting('thousands', e.target.value)}><option value="">None</option><option value=",">Comma</option><option value=".">Period</option><option value=" ">Space</option></select></label>
      <label>Allowed currency codes<input className="input" value={settings.currencies} maxLength={255} placeholder="USD,SAR" onChange={(e) => setSetting('currencies', e.target.value)} /></label>
    </div></details>
    <button type="submit" className="btn btn-primary" disabled={busy || !mapping.identity}>{busy ? 'Analyzing…' : 'Analyze with this mapping'}</button>
  </form>;
}
