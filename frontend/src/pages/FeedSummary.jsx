import CompanyDataSteps from '../components/feed/CompanyDataSteps.jsx';
import { useEffect, useState } from 'react';
import { apiClient } from '../services/apiClient.js';
import { Badge } from '../components/ui/Layout.jsx';
import { DownloadIcon } from '../components/icons.jsx';
import DateTime from '../components/DateTime.jsx';
import { feedScopeLabel, FORMAT_LABELS, formatMoney, inclusiveDaysToUtcRange, saveBlob, utcRangeToInclusiveDays } from '../reports/reportModels.js';
import '../reports/reports.css';

const RULE_NAMES = Object.freeze({ segregation_of_duties: 'Segregation of Duties', approval_limits: 'Approval Limits', duplicate_payment: 'Duplicate Payments', invoice_splitting: 'Invoice Splitting', ghost_vendors: 'Ghost Vendors' });
const COUNT_GROUPS = Object.freeze([
  { title: 'Processing', keys: [['transactions', 'Transactions'], ['completed', 'Processed'], ['pending', 'Pending'], ['blocked', 'Blocked'], ['other_unprocessed', 'Other unprocessed']] },
  { title: 'Evaluation', keys: [['combined_risk_scored', 'Combined risk scored'], ['combined_risk_unscored', 'Processed without combined risk'], ['failed_transactions', 'Flagged by rules']] },
  { title: 'Exception review', keys: [['open_exceptions', 'Open'], ['in_review', 'In review'], ['closed_exceptions', 'Closed']] },
]);
const KNOWN = new Set(COUNT_GROUPS.flatMap((group) => group.keys.map(([key]) => key)));
const readable = (value) => String(value).replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const count = (value) => (Number.isFinite(value) ? value.toLocaleString('en-US') : 'Unavailable');

// Source-scoped report of uploaded company transactions. This population is
// separate from Business Reports and the main Dashboard.
export default function FeedSummary({ source, compactHeader = false, showSteps = !compactHeader }) {
  const [teams, setTeams] = useState([]);
  const [team, setTeam] = useState('');
  const [mode, setMode] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [report, setReport] = useState(null);
  const [filters, setFilters] = useState(null);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [downloading, setDownloading] = useState(null);
  const [downloadError, setDownloadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [allDepartments, setAllDepartments] = useState(false);
  const [request, setRequest] = useState({ query: { source_id: source } });
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    apiClient.get('/feed-review/summary', { query: request.query })
      .then((data) => { if (active) { setReport(data); setFilters(request.query); } })
      .catch((err) => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [request]);
  useEffect(() => {
    let active = true;
    apiClient.get('/feed-review/exception-teams', { query: { source_id: source } })
      .then((data) => { if (active) setTeams(Array.isArray(data?.items) ? data.items : []); })
      .catch(() => { if (active) setTeams([]); });
    return () => { active = false; };
  }, [source]);
  function update(event) {
    event.preventDefault();
    const period = mode === 'range' ? inclusiveDaysToUtcRange(from, to) : { ok: true, range: null };
    if (!period.ok) { setFormError(period.error); return; }
    setFormError('');
    setRequest({ query: { source_id: source, team_id: team || undefined, ...period.range } });
  }
  async function download(format) {
    if (downloading || !filters) return;
    setDownloading(format); setDownloadError('');
    try { saveBlob(await apiClient.getFile('/feed-review/summary/download', { query: { ...filters, format } }), `Feed-Summary-${source}.${format}`); }
    catch (err) { setDownloadError(`${FORMAT_LABELS[format]} download failed: ${err.message}`); }
    finally { setDownloading(null); }
  }
  const days = report ? utcRangeToInclusiveDays(report.period_start, report.period_end) : null;
  const teamName = report?.team_id ? teams.find((item) => item.id === report.team_id)?.name ?? 'Selected team' : null;
  const extraCounts = report ? Object.entries(report.counts ?? {}).filter(([key]) => !KNOWN.has(key)) : [];

  return <section className="feed-summary" aria-labelledby="feed-summary-heading" aria-busy={loading}>
    {showSteps && <CompanyDataSteps source={source} active="summary" />}
    <header className="feed-summary-header">
      <div>
        <p className="page-eyebrow">{compactHeader ? 'Analysis summary · uploaded file' : 'Uploaded company data'}</p>
        <h2 id="feed-summary-heading" className={compactHeader ? 'sr-only' : undefined}>Analysis Summary</h2>
        {!compactHeader && <p className="muted">{source}</p>}
        <details className="view-help"><summary>Report scope</summary><p>Covers transactions in this uploaded file only. They are never mixed into connected-data Business Reports or the connected Dashboard.</p></details>
      </div>
      {report && <div className="report-view-actions" role="group" aria-label="Export feed summary">
        {['pdf', 'xlsx', 'html'].map((format) => <button key={format} type="button" className={`btn ${format === 'pdf' ? 'btn-primary' : 'btn-secondary'} btn-sm`}
          disabled={Boolean(downloading) || loading} aria-busy={downloading === format} onClick={() => download(format)}>
          <DownloadIcon aria-hidden="true" />{downloading === format ? `Preparing ${FORMAT_LABELS[format]}…` : `Download ${FORMAT_LABELS[format]}`}
        </button>)}
      </div>}
    </header>

    <form className="feed-summary-filters report-generator-form" onSubmit={update}>
      <label className="field"><span className="field-label">Team</span>
        <select value={team} onChange={(event) => setTeam(event.target.value)}><option value="">Default scope for my role</option>
          {teams.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <fieldset className="report-period-choice is-inline">
        <legend>Arrival period</legend>
        <label className="report-radio"><input type="radio" name="feed-period" checked={mode === 'all'} onChange={() => setMode('all')} /><span>All arrivals</span></label>
        <label className="report-radio"><input type="radio" name="feed-period" checked={mode === 'range'} onChange={() => setMode('range')} /><span>Date range</span></label>
      </fieldset>
      {mode === 'range' && <>
        <label className="field"><span className="field-label">From</span><input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
        <label className="field"><span className="field-label">To (included)</span><input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
      </>}
      <button className="btn btn-secondary" type="submit" disabled={loading}>{loading && report ? 'Updating…' : 'Update summary'}</button>
    </form>
    {formError && <p role="alert" className="inline-alert">{formError}</p>}
    {downloadError && <p role="alert" className="inline-alert">{downloadError}</p>}
    {downloading && <p className="inline-status" role="status">Preparing {FORMAT_LABELS[downloading]}… Each download builds a fresh snapshot with these filters.</p>}
    {error && <div role="alert" className="inline-alert"><p>{report ? `Couldn't update the summary. Showing the last loaded report. ${error}` : `The summary couldn't be loaded. ${error}`}</p>
      <button className="btn btn-secondary btn-sm" type="button" onClick={() => setRequest({ query: request.query })}>Retry summary</button></div>}
    {loading && !report && <p className="feed-status" role="status">Loading summary…</p>}

    {report && <FeedSummaryPreview report={report} />}
    {report && <details className="report-full"><summary>View full report</summary><div className={`feed-summary-body${loading ? ' is-refreshing' : ''}`}>
      <dl className="feed-summary-meta">
        <div><dt>Scope</dt><dd><Badge tone="info">{feedScopeLabel(report.scope)}</Badge>{teamName && <span>{teamName}</span>}</dd></div>
        <div><dt>Arrival period (UTC)</dt><dd>{days ? `${days.from} – ${days.to}` : 'All arrivals'}</dd></div>
        <div><dt>As of</dt><dd><DateTime value={report.as_of} /></dd></div>
      </dl>

      <div className="feed-count-groups">{COUNT_GROUPS.map((group) => <section key={group.title} className="feed-count-group" aria-label={group.title}>
        <h3>{group.title}</h3>
        <dl>{group.keys.map(([key, labelText]) => <div key={key}><dt>{labelText}</dt><dd data-summary-count={key}>{count(report.counts?.[key])}</dd></div>)}</dl>
      </section>)}
      {extraCounts.length > 0 && <section className="feed-count-group" aria-label="Other counts"><h3>Other</h3>
        <dl>{extraCounts.map(([key, value]) => <div key={key}><dt>{readable(key)}</dt><dd data-summary-count={key}>{count(value)}</dd></div>)}</dl></section>}
      </div>

      <section className="feed-summary-section" aria-labelledby="feed-rules-heading">
        <h3 id="feed-rules-heading">Rule outcomes</h3>
        <div className="table-wrap"><table className="data-table feed-summary-table" aria-label="Summary rules"><thead><tr><th>Control</th><th className="numeric">Passed</th><th className="numeric">Failed</th><th className="numeric">Not evaluated</th><th className="numeric">Missing or unknown</th></tr></thead>
          <tbody>{(report.rules ?? []).map((rule) => <tr key={rule.rule_key}><td data-label="Control">{RULE_NAMES[rule.rule_key] ?? readable(rule.rule_key)}</td><td data-label="Passed" className="numeric">{count(rule.passed)}</td>
            <td data-label="Failed" className="numeric">{count(rule.failed)}</td><td data-label="Not evaluated" className="numeric">{count(rule.not_evaluated)}</td><td data-label="Missing or unknown" className="numeric">{count(rule.missing_or_unknown)}</td></tr>)}</tbody></table></div>
      </section>

      <section className="feed-summary-section" aria-labelledby="feed-currency-heading">
        <h3 id="feed-currency-heading">Recorded amounts by currency</h3>
        <p className="muted">Each currency is totaled separately; there is no conversion or combined total. Recorded amounts are not losses.</p>
        {report.currencies?.length ? <div className="table-wrap"><table className="data-table feed-summary-table" aria-label="Summary currencies"><thead><tr><th>Currency</th><th className="numeric">Transactions</th><th className="numeric">With an amount</th><th className="numeric">Recorded total</th><th className="numeric">Flagged by rules</th></tr></thead>
          <tbody>{report.currencies.map((item) => <tr key={item.currency || 'unspecified'}><td data-label="Currency">{item.currency || 'Unspecified'}</td><td data-label="Transactions" className="numeric">{count(item.transactions)}</td><td data-label="With an amount" className="numeric">{count(item.amounts_recorded)}</td>
            <td data-label="Recorded total" className="numeric">{item.recorded_amount != null ? formatMoney(item.recorded_amount, item.currency) : 'Unavailable'}</td><td data-label="Flagged by rules" className="numeric">{item.failed_recorded_amount != null ? formatMoney(item.failed_recorded_amount, item.currency) : 'None recorded'}</td></tr>)}</tbody></table></div>
          : <p className="muted">No currency amounts in this scope.</p>}
      </section>

      <section className="feed-summary-section" aria-labelledby="feed-department-heading">
        <h3 id="feed-department-heading">Departments and categories</h3>
        {Array.isArray(report.departments) ? <>
          {report.departments_truncated && <p className="report-truncation" role="note">Showing the largest {count(report.departments_limit)} of {count(report.departments_group_count)} department and currency groups. Exports include the same groups.</p>}
          {report.departments.length ? <div className="table-container"><table className="data-table feed-summary-table" aria-label="Summary departments"><thead><tr><th>Department / category</th><th>Currency</th><th className="numeric">Transactions</th><th className="numeric">Processed</th><th className="numeric">Flagged by rules</th><th className="numeric">Recorded amount</th></tr></thead>
            <tbody>{(allDepartments ? report.departments : report.departments.slice(0, 10)).map((item) => <tr key={JSON.stringify([item.category, item.currency])}>
              <td data-label="Department / category">{item.category || 'Uncategorized'}</td><td data-label="Currency">{item.currency || 'Unspecified'}</td><td data-label="Transactions" className="numeric">{count(item.transactions)}</td><td data-label="Processed" className="numeric">{count(item.completed)}</td><td data-label="Flagged by rules" className="numeric">{count(item.failed_transactions)}</td>
              <td data-label="Recorded amount" className="numeric">{item.recorded_amount != null ? formatMoney(item.recorded_amount, item.currency) : 'Unavailable'}</td>
            </tr>)}</tbody></table></div> : <p className="muted">No department groups in this scope.</p>}
          {report.departments.length > 10 && <button type="button" className="btn btn-ghost btn-sm feed-summary-more" aria-expanded={allDepartments} onClick={() => setAllDepartments((value) => !value)}>
            {allDepartments ? 'Show the largest 10' : `Show all ${report.departments.length.toLocaleString('en-US')} listed groups`}</button>}
        </> : <p className="muted">Department breakdown is unavailable for this report.</p>}
      </section>

      <p className={report.schedule_truncated ? 'report-truncation' : 'muted'} role={report.schedule_truncated ? 'note' : undefined}>
        {report.schedule_truncated ? 'Schedule truncated: ' : ''}the transaction schedule in exports lists the latest {count(report.schedule?.length)} of {count(report.counts?.transactions)} transactions (maximum {count(report.schedule_limit)}). Totals above cover every transaction in scope.
      </p>
    </div></details>}
  </section>;
}

// Compact preview: four numbers, control failures and review state.
function FeedSummaryPreview({ report }) {
  const c = report.counts ?? {};
  const rules = (report.rules ?? []).filter((rule) => Number.isFinite(rule.failed)).sort((a, b) => b.failed - a.failed);
  const max = Math.max(0, ...rules.map((rule) => rule.failed));
  const reviewTotal = (c.open_exceptions ?? 0) + (c.in_review ?? 0) + (c.closed_exceptions ?? 0);
  const review = [['open', 'Open', c.open_exceptions], ['medium', 'In review', c.in_review], ['low', 'Closed', c.closed_exceptions]];
  return <div className="report-summary">
    <dl className="report-summary-metrics">
      <div><dt>Transactions</dt><dd>{count(c.transactions)}</dd></div>
      <div><dt>Processed</dt><dd>{count(c.completed)}</dd></div>
      <div className="is-high"><dt>Flagged by rules</dt><dd>{count(c.failed_transactions)}</dd></div>
      <div><dt>Needs review</dt><dd>{Number.isFinite(c.open_exceptions) && Number.isFinite(c.in_review) ? count(c.open_exceptions + c.in_review) : 'Unavailable'}</dd></div>
    </dl>
    <div className="report-summary-charts">
      <section aria-labelledby="feed-chart-controls"><h3 id="feed-chart-controls">Control failures</h3>
        {rules.length ? <ol className="report-bars">{rules.map((rule) => <li key={rule.rule_key}><span>{RULE_NAMES[rule.rule_key] ?? readable(rule.rule_key)}</span>
          <span className="report-bar-track" aria-hidden="true"><span style={{ width: `${max ? (rule.failed / max) * 100 : 0}%` }} /></span><strong>{count(rule.failed)}</strong></li>)}</ol>
          : <p className="report-document-note">No control results recorded.</p>}
      </section>
      <section aria-labelledby="feed-chart-review"><h3 id="feed-chart-review">Review status</h3>
        {reviewTotal > 0 ? <><div className="report-risk-bar" role="img" aria-label={review.map(([, name, value]) => `${name} ${value ?? 0}`).join(', ')}>
          {review.map(([key, , value]) => value ? <span key={key} className={`is-${key === 'open' ? 'high' : key}`} style={{ flexGrow: value }} /> : null)}
        </div>
        <ul className="report-chart-legend">{review.map(([key, name, value]) => <li key={key} className={`is-${key === 'open' ? 'high' : key}`}><span aria-hidden="true" />{name}<strong>{count(value)}</strong></li>)}</ul></>
          : <p className="report-document-note">No records needed review.</p>}
      </section>
    </div>
  </div>;
}
