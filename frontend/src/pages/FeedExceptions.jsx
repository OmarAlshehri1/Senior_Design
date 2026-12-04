import AssessmentSummary, { AccountingOverview } from '../components/AssessmentSummary.jsx';
import { formatDateOnly, formatTimestamp } from '../utils/dateTime.js';
import { useContext, useEffect, useRef, useState } from 'react';
import { apiClient } from '../services/apiClient.js';
import useAuthorization from '../auth/useAuthorization.js';
import AppContext from '../context/contextStore';
import { Badge, Panel } from '../components/ui/Layout.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/RequestStateView.jsx';
import { DownloadIcon } from '../components/icons.jsx';
import { formatAmount, riskStatusPillClass } from '../components/statusUtils';
import { FORMAT_LABELS, saveBlob } from '../reports/reportModels.js';
import { UPLOADED_RULES, uploadedAssessment } from '../workspace/uploadedModels.js';

const PAGE_SIZE = 25;
const REFRESH_MS = 15000;
const label = (value) => String(value).replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
const metric = (value) => value == null ? 'Unavailable' : typeof value === 'boolean' ? (value ? 'Yes' : 'No')
  : Array.isArray(value) ? value.map(label).join(', ') || 'None' : String(value);
const ruleName = (key) => UPLOADED_RULES[key] ?? label(key);
const RISK = Object.freeze({ LOW: 'Low Risk', MEDIUM: 'Medium Risk', HIGH: 'High Risk' });
const riskLabel = (row) => (row?.risk_score == null ? 'Not scored' : RISK[row.risk_level] ?? 'Not scored');
const STATUS = Object.freeze({ OPEN: ['Open', 'info'], IN_REVIEW: ['In review', 'medium'], CLOSED: ['Closed', 'low'] });
function StatusBadge({ status }) {
  const [text, tone] = STATUS[status] ?? [label(status ?? 'Unavailable'), 'neutral'];
  return <Badge tone={tone}>{text}</Badge>;
}
const score = (value, missing = 'Unavailable') => (value == null ? missing : `${value}/100`);

// Uploaded rule exceptions, presented through the same review experience as
// application alerts. They keep their own storage and review workflow: no
// application alert exists for them and review decisions never change rule outcomes.
export default function FeedExceptions({ source }) {
  const { effectiveRole } = useAuthorization();
  // Refreshes with the shared application refresh when mounted inside the app shell.
  const { dataRevision = 0 } = useContext(AppContext) ?? {};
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
  const [refreshing, setRefreshing] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [revision, setRevision] = useState(0);
  const detailRef = useRef(null);

  // Stale-while-revalidate: the current page stays visible during refreshes.
  useEffect(() => {
    let active = true;
    let timer;
    async function refresh() {
      if (active) setRefreshing(true);
      try {
        const data = await apiClient.get('/feed-review/exceptions', { query: { source_id: source, page, page_size: PAGE_SIZE } });
        if (active) { setResult(data); setError(''); }
      } catch (err) {
        if (active) { setResult(null); setDetail(null); setError(err.message); }
      } finally { if (active) { setRefreshing(false); timer = setTimeout(refresh, REFRESH_MS); } }
    }
    refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [source, page, revision, dataRevision]);

  useEffect(() => {
    let active = true;
    apiClient.get('/feed-review/exception-teams', { query: { source_id: source } })
      .then((data) => { if (active) setTeams(Array.isArray(data?.items) ? data.items : []); })
      .catch(() => { if (active) setTeams([]); });
    return () => { active = false; };
  }, [source]);

  useEffect(() => {
    setDetailError('');
    if (!selected) { setDetail(null); return undefined; }
    let active = true;
    apiClient.get(`/feed-review/exceptions/${selected}`, { query: { source_id: source } })
      .then((data) => { if (active) { setDetail(data); setDetailError(''); } })
      .catch((err) => { if (active) setDetailError(err.message); });
    return () => { active = false; };
  }, [source, selected, revision]);

  useEffect(() => { if (selected) detailRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }); }, [selected]);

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
  const teamName = (id) => teams.find((item) => item.id === id)?.name || id || 'Unassigned';
  const open = (id) => { setSelected(id); setNote(''); setAction('NOTE'); };
  const items = result?.items ?? [];
  const totalPages = Math.max(1, Math.ceil((result?.total ?? 0) / PAGE_SIZE));

  return <div className="feed-review-queue">
    {busy && <p className="inline-status" role="status">{busy}</p>}
    {selected && <div ref={detailRef}><Panel id="feed-review-detail-heading" title={detail ? `Review · ${detail.record_id}` : 'Review'} className="feed-review-detail"
      actions={<><button className="btn btn-ghost btn-sm" type="button" disabled={!!busy} onClick={() => setRevision((value) => value + 1)}>Reload</button>
        <button className="btn btn-secondary btn-sm" type="button" onClick={() => setSelected(null)}>Close</button></>}>
      {detailError && <ErrorState compact title="Review evidence unavailable." message={detailError} onRetry={() => setRevision((value) => value + 1)} />}
      {!detail && !detailError && <LoadingState compact message="Loading review evidence…" />}
      {detail && <div className="feed-review-body">
        <dl className="key-values feed-review-facts">
          <div><dt>Vendor</dt><dd>{detail.vendor_name || 'Unavailable'}</dd></div>
          <div><dt>Amount</dt><dd>{formatAmount(detail.amount == null ? null : Number(detail.amount), detail.currency)}</dd></div>
          <div><dt>Combined risk</dt><dd><span className={riskStatusPillClass(riskLabel(detail))}>{riskLabel(detail)}</span> {score(detail.risk_score, '')}</dd></div>
          <div><dt>Rule score</dt><dd>{score(detail.rule_score)}</dd></div>
          <div><dt>AI score</dt><dd>{score(detail.ai_score, 'AI score unavailable')}</dd></div>
          <div><dt>Status</dt><dd><StatusBadge status={detail.review.status} />{detail.review.resolution ? ` · ${label(detail.review.resolution)}` : ''}</dd></div>
          <div><dt>Assigned team</dt><dd>{teamName(detail.review.team_id)}</dd></div>
          <div><dt>Original date</dt><dd>{detail.source_date ? formatDateOnly(detail.source_date) : 'Unavailable'}</dd></div>
        </dl>
        <AssessmentSummary assessment={uploadedAssessment(detail)} /><section aria-labelledby="feed-review-controls"><h3 id="feed-review-controls" className="feed-review-subheading">Accounting Rules Evaluation</h3>
          <AccountingOverview rules={detail.rules} ruleScore={detail.rule_score} ruleStatus={detail.rule_status} /><ul className="feed-review-controls">{detail.rules.map((rule) => <li key={rule.rule_key}>
            <span>{ruleName(rule.rule_key)}</span>
            <Badge tone={rule.status === 'FAILED' ? 'high' : rule.status === 'PASSED' ? 'low' : 'neutral'}>{label(rule.status)}</Badge>
            {rule.detail && <p>{rule.detail}</p>}
          </li>)}</ul>
        </section>
        {detail.evidence?.length > 0 && <details className="inline-disclosure"><summary>Rule evidence</summary>
          {detail.evidence.map((item) => <section key={item.rule_key}><h4>{ruleName(item.rule_key)}</h4>
            <dl className="key-values columns-2">{Object.entries(item.metrics).map(([key, value]) => <div key={key}><dt>{label(key)}</dt><dd>{metric(value)}</dd></div>)}</dl>
          </section>)}
          <p className="muted">Clock: {detail.time_basis ? label(detail.time_basis) : 'Unavailable'} · Arrival: {detail.received_at ? formatTimestamp(detail.received_at, { seconds: false }) : 'Unavailable'} · Verified approval limit: {detail.verified_approval_limit != null ? `${detail.verified_approval_limit} ${detail.currency ?? ''}`.trim() : 'Unavailable'} · Version {detail.review.version}</p>
        </details>}
        {manager && <div className="exception-export" role="group" aria-label="Export exception evidence">
          <span><strong>Export evidence</strong> · this record and its review state</span>
          <span className="exception-export-actions">{['pdf', 'xlsx', 'html'].map((format) => <button className="btn btn-secondary btn-sm" key={format} type="button" disabled={!!busy}
            aria-label={`Export exception evidence as ${FORMAT_LABELS[format]}`} onClick={() => download(format)}><DownloadIcon aria-hidden="true" />{FORMAT_LABELS[format]}</button>)}</span>
          {exportError && <p role="alert" className="inline-alert">{exportError}</p>}
        </div>}
        <form onSubmit={submit} className="feed-review-form"><fieldset disabled={!!busy} className="exception-action-fields">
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
          <label className="field feed-review-note">Review note <textarea required maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} /></label>
          <button className="btn btn-primary" type="submit" disabled={busy || !note.trim()}>Save review</button>
        </fieldset></form>
        <details className="inline-disclosure"><summary>Review history · {detail.event_count} {detail.event_count === 1 ? 'event' : 'events'}</summary>
          <ol className="feed-review-history">{detail.events.map((entry) => <li key={entry.version}><strong>{entry.actor_name}</strong> <span className="muted">({entry.actor_role}) · {formatTimestamp(entry.created_at, { seconds: false })}</span><p>{label(entry.action)}{entry.note ? `: ${entry.note}` : ''}</p></li>)}</ol>
          {detail.event_count > detail.events.length && <p className="muted">Showing the latest {detail.events.length} events.</p>}
        </details>
      </div>}
    </Panel></div>}

    <section className={`panel panel-table${refreshing && result ? ' is-refreshing' : ''}`} aria-label="Needs review queue" aria-busy={!result && !error}>
      {refreshing && result && <span className="panel-refresh-bar" aria-hidden="true" />}
      {error && !result ? <ErrorState title="The review queue is unavailable." message={error} onRetry={() => setRevision((n) => n + 1)} />
        : !result ? <LoadingState message="Loading records that need review…" />
          : items.length === 0 ? <EmptyState title="Nothing needs review." message="Records flagged by the accounting controls in this file appear here." />
            : <div className="table-wrap"><table className="data-table alerts-table feed-review-table">
              <thead><tr><th>Severity</th><th>Transaction</th><th>Reason</th><th>Assigned team</th><th>Status</th><th className="numeric">Amount</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{items.map((row) => {
                const failed = (row.rules ?? []).filter((rule) => rule.status === 'FAILED').map((rule) => ruleName(rule.rule_key));
                return <tr key={row.id} className={`clickable${selected === row.id ? ' row-focused' : ''}`} tabIndex={0} role="link" aria-label={`Review ${row.record_id}`}
                  onClick={() => open(row.id)} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); open(row.id); } }}>
                  <td data-label="Severity"><span className={riskStatusPillClass(riskLabel(row))}>{riskLabel(row)}</span>{row.risk_score != null && <span className="secondary-metadata">Score {row.risk_score}</span>}</td>
                  <td data-label="Transaction"><span className="cell-primary truncate" title={row.vendor_name || undefined}>{row.vendor_name || '—'}</span><span className="secondary-metadata reference-text">{row.record_id}</span></td>
                  <td data-label="Reason"><span className="cell-primary alert-rules">{failed.join(' · ') || 'Control exception'}</span></td>
                  <td data-label="Assigned team">{row.review?.team_id ? teamName(row.review.team_id) : <span className="muted">Unassigned</span>}</td>
                  <td data-label="Status"><StatusBadge status={row.review?.status} /></td>
                  <td data-label="Amount" className="numeric">{formatAmount(row.amount == null ? null : Number(row.amount), row.currency)}</td>
                  <td className="cell-actions" data-label="Actions"><button className="btn btn-secondary btn-sm" type="button" onClick={(event) => { event.stopPropagation(); open(row.id); }}>Review</button></td>
                </tr>;
              })}</tbody></table></div>}
      {result && result.total > PAGE_SIZE && <div className="pagination-bar">
        <p className="pagination-summary">Page {page} of {totalPages} · {result.total.toLocaleString('en-US')} records</p>
        <nav className="pagination-pages" aria-label="Review queue pages">
          <button className="btn btn-secondary btn-sm" type="button" disabled={page === 1} onClick={() => { setSelected(null); setPage(page - 1); }}>Previous</button>
          <button className="btn btn-secondary btn-sm" type="button" disabled={page >= totalPages} onClick={() => { setSelected(null); setPage(page + 1); }}>Next</button>
        </nav>
      </div>}
    </section>
  </div>;
}
