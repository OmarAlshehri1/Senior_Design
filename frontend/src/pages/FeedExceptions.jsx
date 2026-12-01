import CompanyDataSteps from '../components/feed/CompanyDataSteps.jsx';
import { formatDateOnly, formatTimestamp } from '../utils/dateTime.js';
import { useEffect, useState } from 'react';
import { apiClient } from '../services/apiClient.js';
import { FeedCollectionState, RiskBadge, Score } from '../components/feed/FeedResults.jsx';
import useAuthorization from '../auth/useAuthorization.js';
import { DownloadIcon } from '../components/icons.jsx';
import { FORMAT_LABELS, saveBlob } from '../reports/reportModels.js';

const label = (value) => String(value).replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
const metric = (value) => value == null ? 'Unavailable' : typeof value === 'boolean' ? (value ? 'Yes' : 'No')
  : Array.isArray(value) ? value.map(label).join(', ') || 'None' : String(value);

export default function FeedExceptions({ source }) {
  const { effectiveRole } = useAuthorization();
  const manager = ['ADMIN', 'SUPERVISOR'].includes(effectiveRole);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [teams, setTeams] = useState([]);
  const [team, setTeam] = useState('');
  const [note, setNote] = useState('');
  const [action, setAction] = useState('NOTE');
  const [resolution, setResolution] = useState('CONFIRMED_EXCEPTION');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    let timer;
    setResult(null); setLoading(true); setError('');
    async function refresh() {
      if (active) setRefreshing(true);
      try {
        const data = await apiClient.get('/feed-review/exceptions', { query: { source_id: source, page, page_size: 25 } });
        if (active) {
          setResult(data); setError('');
          if (selected && !data.items.some((item) => item.id === selected)) {
            setSelected(null); setDetail(null);
          }
        }
      } catch (err) {
        if (active) { setResult(null); setDetail(null); setError(err.message); }
      } finally { if (active) { setLoading(false); setRefreshing(false); timer = setTimeout(refresh, 5000); } }
    }
    refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [source, page, revision, selected]);

  useEffect(() => {
    let active = true;
    apiClient.get('/feed-review/exception-teams', { query: { source_id: source } })
      .then((data) => { if (active) setTeams(data.items); })
      .catch(() => { if (active) setTeams([]); });
    return () => { active = false; };
  }, [source]);

  useEffect(() => {
    setDetail(null); setDetailError('');
    if (!selected) return undefined;
    let active = true;
    apiClient.get(`/feed-review/exceptions/${selected}`, { query: { source_id: source } })
      .then((data) => { if (active) { setDetail(data); setDetailError(''); } })
      .catch((err) => { if (active) setDetailError(err.message); });
    return () => { active = false; };
  }, [source, selected, revision]);

  async function submit(event) {
    event.preventDefault();
    if (!detail || busy) return;
    setBusy('Saving review…');
    try {
      await apiClient.post(`/feed-review/exceptions/${selected}/actions`, {
        source_id: source, action, expected_version: detail.review.version, note,
        team_id: action === 'ASSIGN' ? team : null,
        resolution: action === 'CLOSE' ? resolution : null,
      });
      setNote(''); setAction('NOTE'); setRevision((value) => value + 1);
    } catch (err) {
      setError(err.status === 409 ? 'This review changed. Reload the evidence before submitting again.' : err.message);
      setDetail(null);
    } finally { setBusy(''); }
  }

  const [exportError, setExportError] = useState('');
  async function download(format) {
    setBusy(`Preparing ${FORMAT_LABELS[format]}…`); setExportError('');
    try {
      saveBlob(await apiClient.getFile(`/feed-review/exceptions/${selected}/download`, { query: { source_id: source, format } }), `Feed-Exception-${selected}.${format}`);
    } catch (err) { setExportError(`${FORMAT_LABELS[format]} export failed: ${err.message}`); }
    finally { setBusy(''); }
  }

  return <section aria-label="Exception review">
    <h2 className="sr-only">Exceptions</h2>
    <CompanyDataSteps source={source} active="exceptions" />
    <details className="view-help"><summary>About exceptions</summary><p>Uploaded exceptions are separate from connected application alerts. Review decisions do not change saved rule outcomes or establish fraud.</p></details>
    {busy && <p role="status">{busy}</p>}
    <FeedCollectionState name="exceptions" loading={loading} refreshing={refreshing} error={error} empty={result?.items.length === 0} onRetry={() => setRevision((n) => n + 1)}>
    {result && <>
      <div className="table-container"><table className="data-table"><thead><tr><th>Record</th><th>Vendor</th><th>Amount</th><th>Review</th><th>Assigned team</th><th>Source</th><th>Combined risk</th><th>Failed rules</th><th>Evidence</th></tr></thead>
        <tbody>{result.items.map((row) => <tr key={row.id}><td data-label="Record">{row.record_id}</td><td data-label="Vendor">{row.vendor_name}</td>
          <td data-label="Amount">{row.amount} {row.currency}</td><td data-label="Review">{row.review.status}</td>
          <td data-label="Assigned team">{teams.find((item) => item.id === row.review.team_id)?.name || row.review.team_id || 'Unassigned'}</td>
          <td data-label="Source">{row.source_id || source}</td>
          <td data-label="Combined risk"><Score value={row.risk_score} unavailable="Not scored" /> <RiskBadge row={row} /></td>
          <td data-label="Failed rules">{row.rules.filter((rule) => rule.status === 'FAILED').map((rule) => label(rule.rule_key)).join(', ')}</td>
          <td data-label="Evidence"><button className="btn btn-secondary" type="button" onClick={() => { setSelected(row.id); setNote(''); setAction('NOTE'); }}>Open review</button></td></tr>)}</tbody></table></div>
      <button className="btn btn-secondary" type="button" disabled={page === 1} onClick={() => { setSelected(null); setPage(page - 1); }}>Previous</button>
      <span> Page {page} · {result.total} exceptions </span>
      <button className="btn btn-secondary" type="button" disabled={page * 25 >= result.total} onClick={() => { setSelected(null); setPage(page + 1); }}>Next</button>
    </>}
    </FeedCollectionState>
    {selected && <div>
      <h3>Saved evidence and review</h3>
      <button className="btn btn-secondary" type="button" onClick={() => setSelected(null)}>Close</button>
      <button className="btn btn-secondary" type="button" disabled={!!busy} onClick={() => setRevision((value) => value + 1)}>Reload evidence</button>
      {detailError && <p role="alert">{detailError}</p>}
      {!detail && !detailError && !error && <p role="status">Loading exception evidence…</p>}
      {detail && <>
        <p>{detail.record_id} · {detail.vendor_name || 'Unavailable'} · {detail.amount ?? 'Unavailable'} {detail.currency} · Source: {detail.source_id || source}</p>
        {manager && <div className="exception-export" role="group" aria-label="Export exception evidence">
          <span><strong>Export evidence</strong> · this exception and its current review state</span>
          <span className="exception-export-actions">{['pdf', 'xlsx', 'html'].map((format) => <button className="btn btn-secondary btn-sm" key={format} type="button" disabled={!!busy}
            aria-label={`Export exception evidence as ${FORMAT_LABELS[format]}`} onClick={() => download(format)}><DownloadIcon aria-hidden="true" />{FORMAT_LABELS[format]}</button>)}</span>
          {exportError && <p role="alert" className="inline-alert">{exportError}</p>}
        </div>}
        <p>Rule score: <Score value={detail.rule_score} /> · AI score: <Score value={detail.ai_score} unavailable="AI score unavailable" /> · Combined risk: <Score value={detail.risk_score} unavailable="Not scored" /> <RiskBadge row={detail} /></p>
        <p>Status: {label(detail.review.status)} · Resolution: {detail.review.resolution ? label(detail.review.resolution) : 'Not decided'} · Version: {detail.review.version}</p>
        <p>Assigned team: {teams.find((item) => item.id === detail.review.team_id)?.name || detail.review.team_id || 'Unassigned'}</p>
        <p>Clock: {detail.time_basis ? label(detail.time_basis) : 'Unavailable'} · Original day: {detail.source_date ? formatDateOnly(detail.source_date) : 'Unavailable'} · Arrival: {detail.received_at ? formatTimestamp(detail.received_at, { seconds: false }) : 'Unavailable'}</p>
        <p>Verified approval limit: {detail.verified_approval_limit != null ? `${detail.verified_approval_limit} ${detail.currency ?? ''}`.trim() : 'Unavailable'}</p>
        <ul>{detail.rules.map((rule) => <li key={rule.rule_key}>{label(rule.rule_key)}: <strong>{label(rule.status)}</strong> — {rule.detail}</li>)}</ul>
        {detail.evidence.map((item) => <section key={item.rule_key}><h4>{label(item.rule_key)} evidence</h4>
          <dl>{Object.entries(item.metrics).map(([key, value]) => <div key={key}><dt>{label(key)}</dt><dd>{metric(value)}</dd></div>)}</dl>
        </section>)}
        <form onSubmit={submit}><fieldset disabled={!!busy} className="exception-action-fields">
          <label className="field">Action <select value={action} onChange={(event) => setAction(event.target.value)}>
            <option value="NOTE">Add note</option>
            {detail.review.status === 'OPEN' && <option value="START_REVIEW">Start review</option>}
            {manager && detail.review.status !== 'CLOSED' && <><option value="ASSIGN">Assign team</option><option value="CLOSE">Close with decision</option></>}
            {manager && detail.review.status === 'CLOSED' && <option value="REOPEN">Reopen</option>}
          </select></label>
          {action === 'ASSIGN' && <label className="field">Team <select required value={team} onChange={(event) => setTeam(event.target.value)}>
            <option value="">Select an eligible team</option>{teams.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>}
          {action === 'CLOSE' && <label className="field">Decision <select value={resolution} onChange={(event) => setResolution(event.target.value)}>
            <option value="CONFIRMED_EXCEPTION">Confirmed exception (not confirmed fraud)</option><option value="DISMISSED">Dismissed</option>
          </select></label>}
          <label className="field">Review note <textarea required maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} /></label>
          <button className="btn btn-secondary" type="submit" disabled={busy || !note.trim()}>Save review</button>
        </fieldset></form>
        <h3>Review history</h3><p>Showing {detail.events.length} of {detail.event_count} events (latest 100 maximum).</p>
        <ol>{detail.events.map((entry) => <li key={entry.version}>{formatTimestamp(entry.created_at, { seconds: false })} · {entry.actor_name} ({entry.actor_role}) · {entry.action}: {entry.note}</li>)}</ol>
      </>}
    </div>}
  </section>;
}
