import CompanyDataSteps from '../components/feed/CompanyDataSteps.jsx';
import { useEffect, useState } from 'react';
import { apiClient } from '../services/apiClient.js';
import { IMPORT_FIELDS, createImportMapping, restoreImportMapping } from '../services/companyImportMapping.js';
import { ImportProgress, PreviewCounts, readable } from '../components/feed/FeedResults.jsx';
import './feedReview.css';
import './companyImports.css';
import useAuthorization from '../auth/useAuthorization.js';
import { useNavigate } from 'react-router-dom';
import { useWorkspace } from '../workspace/WorkspaceProvider.jsx';

const defaults = { decimal: '.', thousands: '', timeFormat: 'iso8601', currencies: '', actorNamespace: '', vendorNamespace: '' };
const message = (e) => e.status === 409
  ? 'A transaction reference already exists with different data or mapping. Nothing was imported. Check the file and try again.'
  : e.status === 422 ? `${e.message || 'Validation failed.'} Check the file, column mapping and declared formats.`
    : e.message || 'The import service is unavailable. Try again.';

export default function CompanyImports() {
  const { effectiveRole } = useAuthorization();
  // Feed Summary is a manager report; the backend enforces the same roles.
  const canSummarize = ['ADMIN', 'SUPERVISOR'].includes(effectiveRole);
  const navigate = useNavigate();
  const { sources: workspaceSources, selectUploaded } = useWorkspace();
  // Switching workspace is a view change only; imported evidence is never moved or deleted.
  const openUploaded = (sourceId) => { selectUploaded(sourceId); navigate('/'); };
  const [available, setAvailable] = useState(null);
  const [limits, setLimits] = useState(null);
  const [sources, setSources] = useState([]);
  const [source, setSource] = useState('');
  const [file, setFile] = useState(null);
  const [upload, setUpload] = useState(null);
  const [columns, setColumns] = useState({});
  const [identity, setIdentity] = useState('');
  const [settings, setSettings] = useState(defaults);
  const [preview, setPreview] = useState(null);
  const [profileName, setProfileName] = useState('');
  const [history, setHistory] = useState({ profiles: [], items: [] });
  const [progress, setProgress] = useState(null);
  const [trackingId, setTrackingId] = useState(null);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [retry, setRetry] = useState(0);
  const [historyRetry, setHistoryRetry] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState('');
  const [progressError, setProgressError] = useState('');
  const [progressRetry, setProgressRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setAvailable(null); setError('');
    async function load() {
      try {
        const capability = await apiClient.get('/company-imports/capabilities', { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (!capability.enabled) setAvailable(false);
        setLimits({ rows: capability.max_rows, bytes: capability.max_bytes });
        if (capability.enabled) {
          const result = await apiClient.get('/company-imports/sources', { signal: controller.signal });
          if (!controller.signal.aborted) { setSources(result.items); setSource(result.items[0]?.id || ''); setAvailable(true); }
        }
      } catch (e) { if (!controller.signal.aborted) { setAvailable(null); setError(message(e)); } }
    }
    load();
    return () => controller.abort();
  }, [retry]);

  useEffect(() => {
    if (!source) return;
    const controller = new AbortController();
    setHistoryLoading(true); setHistoryError('');
    apiClient.get('/company-imports/history', { query: { source_id: source }, signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setHistory(value); })
      .catch((e) => { if (!controller.signal.aborted) setHistoryError(message(e)); })
      .finally(() => { if (!controller.signal.aborted) setHistoryLoading(false); });
    return () => controller.abort();
  }, [source, confirmed, historyRetry]);

  useEffect(() => {
    if (!confirmed || !trackingId) return;
    const controller = new AbortController();
    let timer;
    async function poll() {
      try {
        const value = await apiClient.get(`/company-imports/${trackingId}/progress`, {
          query: { source_id: source }, signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setProgress(value); setProgressError('');
          if (value.pending > 0) timer = setTimeout(poll, 2500);
        }
      } catch (e) { if (!controller.signal.aborted) { setProgressError(message(e)); timer = setTimeout(poll, 5000); } }
    }
    poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [confirmed, trackingId, source, progressRetry]);

  function invalidate() { setPreview(null); setError(''); }
  function reset() { setUpload(null); setPreview(null); setProgress(null); setTrackingId(null); setConfirmed(false); setError(''); setProgressError(''); }
  async function inspect(sheet) {
    if (!file || !source) return;
    reset(); setColumns({}); setIdentity(''); setSettings(defaults); setBusy('Uploading…');
    try {
      const value = await apiClient.postRaw('/company-imports/uploads', file, {
        query: { source_id: source, filename: file.name, ...(sheet ? { sheet } : {}) },
        headers: { 'Content-Type': 'application/octet-stream' },
      });
      setUpload(value);
    } catch (e) { setError(message(e)); }
    finally { setBusy(''); }
  }
  async function validate(event) {
    event.preventDefault(); setPreview(null); setBusy('Validating…'); setError('');
    try {
      const result = await apiClient.post(`/company-imports/${upload.id}/preview`, {
        source_id: source, identity_column: identity, mapping: createImportMapping(columns, settings),
      });
      setPreview(result);
    } catch (e) { setPreview(null); setError(message(e)); }
    finally { setBusy(''); }
  }
  async function confirm() {
    setBusy('Confirming…'); setError('');
    try {
      await apiClient.post(`/company-imports/${upload.id}/confirm`, {
        source_id: source, revision: preview.revision, profile_name: profileName.trim() || null,
      });
      setTrackingId(upload.id); setConfirmed(true);
    } catch (e) { setError(message(e)); }
    finally { setBusy(''); }
  }
  function optionList() { return <><option value="">Not provided</option>{upload.columns.map((c) => <option key={c}>{c}</option>)}</>; }

  return <div className="page feed-review company-imports">
    <h1>Import Transactions</h1>
    <CompanyDataSteps source={source} active="import" />
    <details className="view-help"><summary>About imports</summary><p>Files are saved to an uploaded workspace. Connected transactions remain separate.</p></details>
    <details className="import-step-details"><summary>Import steps</summary><ol className="import-steps" aria-label="Import workflow">{['Select source', 'Upload file', 'Map columns', 'Validate / preview', 'Confirm import', 'Processing', 'Review results'].map((step, index) => {
      const current = busy === 'Validating…' ? 3 : confirmed ? (progress?.pending === 0 ? 6 : 5) : preview ? 4 : upload ? 2 : file ? 1 : 0;
      return <li key={step} aria-current={index === current ? 'step' : undefined}><span>{index + 1}</span>{step}</li>;
    })}</ol></details>
    {busy && <p className="feed-status" role="status">{busy}</p>}
    {error && <p role="alert">{error}</p>}
    {available === null ? error ? <button onClick={() => setRetry((n) => n + 1)}>Retry availability</button> : <p role="status">Checking import availability…</p> : !available
      ? <p>Transaction imports are not enabled for this environment. Contact your administrator.</p>
      : !sources.length ? <p>No company sources are assigned to you. A system operator must register a source and grant import access first.</p>
        : <>
          <section aria-label="Upload transactions">
            <h2>Select source and upload</h2>
            <p className="import-limits">CSV / XLSX · up to {limits?.rows?.toLocaleString() ?? 'Unavailable'} rows · {limits?.bytes == null ? 'Unavailable' : limits.bytes / (1024 * 1024)} MiB · 64 columns</p>
            <fieldset disabled={!!busy}>
              <label>Company source<select value={source} onChange={(e) => {
                setSource(e.target.value); setFile(null); reset(); setHistory({ profiles: [], items: [] });
                setColumns({}); setIdentity(''); setSettings(defaults);
              }}>{sources.map((s) => <option key={s.id}>{s.id}</option>)}</select></label>
              <label>Transaction file<input key={source} type="file" accept=".csv,.xlsx" onChange={(e) => {
                const selected = e.target.files[0]; reset();
                if (selected && limits && selected.size > limits.bytes) { setError(`Choose a file no larger than ${limits.bytes / (1024 * 1024)} MiB.`); setFile(null); }
                else setFile(selected || null);
              }} /></label>
              <button disabled={!file || busy} onClick={() => inspect()}>{busy === 'Uploading…' ? busy : 'Upload file'}</button>
            </fieldset>
          </section>
          {upload && <section aria-label="Column mapping">
            <h2>Map source columns to system fields</h2><p>{upload.filename}: {upload.total} rows. A transaction reference must uniquely identify each record across future uploads.</p>
            <fieldset disabled={!!busy || confirmed}>
              {upload.sheets.length > 1 && <label>Worksheet<select value={upload.sheet} onChange={(e) => inspect(e.target.value)}>{upload.sheets.map((s) => <option key={s}>{s}</option>)}</select></label>}
              {history.profiles.length > 0 && <label>Saved mapping<select defaultValue="" onChange={(e) => {
                const profile = history.profiles.find((p) => p.name === e.target.value);
                if (profile) { const restored = restoreImportMapping(profile); setColumns(restored.columns); setSettings(restored.settings); setIdentity(restored.identity); invalidate(); }
              }}><option value="">Choose a saved mapping</option>{history.profiles.map((p) => <option key={p.name}>{p.name}</option>)}</select></label>}
              <p>Choose a SOURCE COLUMN → SYSTEM FIELD. The transaction reference is required; other fields are optional for intake, but missing fields can limit auditing.</p>
              <form onSubmit={validate}>
                <label>Source column → Transaction reference (required)<select required value={identity} onChange={(e) => { setIdentity(e.target.value); invalidate(); }}>{optionList()}</select></label>
                {Object.entries(IMPORT_FIELDS).map(([key, label]) => <label key={key} className="mapping-field"><span>Source column → {label} <small>(optional)</small></span><code>{key}</code><select aria-label={`Source column for ${label}`} value={columns[key] || ''} onChange={(e) => { setColumns({ ...columns, [key]: e.target.value }); invalidate(); }}>{optionList()}</select></label>)}
                </form>
              <p>{Object.values(columns).filter(Boolean).length} of {Object.keys(IMPORT_FIELDS).length} system fields mapped · Reference {identity ? 'selected' : 'required'}</p>
              <details><summary>Declared formats and identity systems</summary><div className="import-settings">
                <label>Date format<select value={settings.timeFormat} onChange={(e) => { setSettings({ ...settings, timeFormat: e.target.value }); invalidate(); }}>
                  <option value="iso8601">Date and time with timezone (ISO 8601)</option><option value="%Y-%m-%d">Date only: YYYY-MM-DD</option><option value="%m/%d/%Y">Date only: MM/DD/YYYY</option><option value="%d/%m/%Y">Date only: DD/MM/YYYY</option>
                </select></label>
                <label>Decimal separator<select value={settings.decimal} onChange={(e) => { setSettings({ ...settings, decimal: e.target.value }); invalidate(); }}><option value=".">Period (123.45)</option><option value=",">Comma (123,45)</option></select></label>
                <label>Thousands separator<select value={settings.thousands} onChange={(e) => { setSettings({ ...settings, thousands: e.target.value }); invalidate(); }}><option value="">None</option><option value=",">Comma</option><option value=".">Period</option><option value=" ">Space</option></select></label>
                {['currencies', 'actorNamespace', 'vendorNamespace'].map((key) => <label key={key}>{({ currencies: 'Allowed currency codes (e.g. USD,SAR)', actorNamespace: 'Actor ID system (when actor columns are mapped)', vendorNamespace: 'Supplier ID system (when supplier reference is mapped)' })[key]}
                  <input value={settings[key]} maxLength={key === 'currencies' ? 255 : 128} onChange={(e) => { setSettings({ ...settings, [key]: e.target.value }); invalidate(); }} /></label>)}
                </div></details>
              <button type="button" disabled={!!busy || !identity} onClick={validate}>{busy === 'Validating…' ? busy : 'Validate all rows'}</button>
            </fieldset>
            <p>Supplier names do not prove identity. Approval limits in a file do not replace verified company policies. Date-only records cannot support checks requiring an exact event time.</p>
          </section>}
          {preview && <section aria-label="Import preview">
            <h2>Review before importing</h2>
            <PreviewCounts counts={preview.counts} />
            <p>{preview.existing_duplicates ?? 'Unavailable'} existing records match and will be reused.</p>
            {preview.conflicts > 0 && <p role="alert">Existing references have different content or mapping on file rows {preview.conflict_rows.join(', ')}. Correct these conflicts before importing.</p>}
            <p>Every row was checked. This table shows up to 10 examples. Field readiness is preliminary; verified identities, policy, history and registry are checked during auditing. Missing reference data or an unapproved model leaves affected rules and risk scores unavailable.</p>
            <div className="import-table"><table><thead><tr><th>File row</th><th>Reference</th><th>Amount</th><th>Currency</th><th>Validation</th><th>Rule fields ready</th><th>Details</th></tr></thead><tbody>{preview.examples.map((row) => <tr key={row.row}>
              <td>{row.row}</td><td>{row.record_id || 'Missing'}</td><td>{row.canonical.amount ?? 'Unavailable'}</td><td>{row.canonical.currency ?? 'Unavailable'}</td><td>{row.intake_status}</td><td>{row.field_eligibility.filter((r) => r.eligible).length}/5</td><td>{row.reasons.map((r) => `${IMPORT_FIELDS[r.field] || readable(r.field)}: ${readable(r.code)}`).join('; ') || 'Valid mapped fields'}</td>
            </tr>)}</tbody></table></div>
            {preview.issues.length > 0 && <div role="alert"><p>Correct these rejected rows{preview.counts.REJECTED > 100 ? ' (first 100 shown)' : ''}:</p><ul>{preview.issues.map((issue) => <li key={issue.row}>Row {issue.row}: {issue.reasons.map((r) => `${IMPORT_FIELDS[r.field] || readable(r.field)}: ${readable(r.code)}`).join('; ')}</li>)}</ul></div>}
            {!confirmed && <><label>Save mapping as (optional)<input maxLength={80} value={profileName} onChange={(e) => setProfileName(e.target.value)} disabled={!!busy} /></label>
              <button disabled={busy || preview.counts.REJECTED > 0 || preview.conflicts > 0} onClick={confirm}>{busy === 'Confirming…' ? busy : 'Confirm import'}</button></>}
          </section>}
          {confirmed && <ImportProgress progress={progress} source={source} error={progressError} onRetry={() => setProgressRetry((n) => n + 1)} canSummarize={canSummarize} />}
          {confirmed && workspaceSources.some((item) => item.id === source) && <section className="import-workspace-callout" aria-label="Use uploaded data">
            <div><h2>Audit this upload</h2><p>Switch the Dashboard, Transactions, Exceptions and Reports to the records uploaded to {source}. Connected data is unchanged and one click away.</p></div>
            <button type="button" className="btn btn-primary" onClick={() => openUploaded(source)}>Open in Uploaded Data</button>
          </section>}
          <section aria-label="Import history"><h2>Recent imports</h2>
            {historyError ? <div role="alert">{historyError}<button onClick={() => setHistoryRetry((n) => n + 1)}>Retry history</button></div> : historyLoading ? <p role="status">Loading import history…</p> : history.items.length ? <ul>{history.items.map((item) => <li key={item.id}>{item.filename} — {item.confirmed_at ? `Confirmed: ${item.inserted ?? 'Unavailable'} new, ${item.duplicates ?? 'Unavailable'} reused` : 'Draft; not imported'}
              {item.confirmed_at && <button disabled={!!busy} onClick={() => {
                setUpload(null); setPreview(null); setProgress(null); setError(''); setProgressError(''); setTrackingId(item.id); setConfirmed(true);
              }}>Check processing</button>}
            </li>)}</ul> : <p>No recent uploads for this source.</p>}
          </section>
        </>}
  </div>;
}
