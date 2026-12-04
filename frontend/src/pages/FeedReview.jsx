import AssessmentSummary, { AccountingOverview } from '../components/AssessmentSummary.jsx';
import { formatTimestamp } from '../utils/dateTime.js';
import { Fragment, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FeedCollectionState, RiskBadge, Score, readable } from '../components/feed/FeedResults.jsx';
import { apiClient } from '../services/apiClient.js';
import FeedExceptions from './FeedExceptions.jsx';
import FeedSummary from './FeedSummary.jsx';
import PaymentsModelReview from './PaymentsModelReview.jsx';
import PaymentsModelDiagnostic from './PaymentsModelDiagnostic.jsx';
import useAuthorization from '../auth/useAuthorization.js';
import { PageHeader, Panel, Badge } from '../components/ui/Layout.jsx';
import { SelectField } from '../components/ui/Filters.jsx';
import './feedReview.css';
import DateTime from '../components/DateTime.jsx';

const time = (value) => value ? formatTimestamp(value, { seconds: false }) : 'Unavailable';

// `workspaceSource` locks the page to the selected uploaded-data workspace
// (Transactions in Uploaded data); without it this is the standalone Feed Review.
export default function FeedReview({ workspaceSource = null }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedSource = workspaceSource ?? searchParams.get('source_id');
  // Deep links (for example from Company Imports or Reports) may open a view directly.
  const requestedView = workspaceSource ? null : searchParams.get('view');
  const [retry, setRetry] = useState(0);
  const [listRetry, setListRetry] = useState(0);
  const [detailRetry, setDetailRetry] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const { effectiveRole } = useAuthorization();
  const [sources, setSources] = useState([]);
  const [source, setSource] = useState('');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [loading, setLoading] = useState(true);
  const [feedEnabled, setFeedEnabled] = useState(false);
  const manager = ['ADMIN', 'SUPERVISOR'].includes(effectiveRole);
  const [exceptions, setExceptions] = useState(requestedView === 'exceptions');
  const [summary, setSummary] = useState(requestedView === 'summary' && manager);
  const [modelReview, setModelReview] = useState(false);
  useEffect(() => {
    setExceptions(requestedView === 'exceptions');
    setSummary(requestedView === 'summary' && manager);
    setModelReview(false); setSelected(null); setDetail(null);
  }, [requestedView, manager]);
  const [modelCapability, setModelCapability] = useState(null);
  const canReviewModel = modelCapability?.enabled && modelCapability.source_id === source;

  useEffect(() => {
    let active = true;
    let timer;
    async function refreshCapability() {
      try {
        const capability = await apiClient.get('/payments-model-review/capabilities');
        if (active) setModelCapability(capability);
      } catch {
        if (active) setModelCapability(null);
      } finally {
        if (active) timer = setTimeout(refreshCapability, 15000);
      }
    }
    refreshCapability();
    return () => { active = false; clearTimeout(timer); };
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setSources([]); setSource(''); setResult(null); setSelected(null); setDetail(null); setPage(1);
    apiClient.get('/feed-review/capabilities').then((capability) => {
      if (!active) return { items: [] };
      setFeedEnabled(capability.enabled === true);
      return capability.enabled ? apiClient.get('/feed-review/sources') : { items: [] };
    }).then((response) => {
      if (!active) return;
      setSources(response.items);
      setSource(requestedSource ? response.items.find((item) => item.id === requestedSource)?.id || '' : response.items[0]?.id || '');
      if (requestedSource && !response.items.some((item) => item.id === requestedSource)) setError('The requested source is not available in your authorized feed sources. Select an assigned source.');
    }).catch((err) => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [retry, requestedSource]);

  useEffect(() => {
    if (!source) return undefined;
    let active = true;
    let timer;
    setResult(null);
    setLoading(true);
    async function refresh() {
      if (active) setRefreshing(true);
      try {
        const response = await apiClient.get('/feed-review/transactions', {
          query: { source_id: source, page, page_size: 25 },
        });
        if (active) { setResult(response); setError(''); }
      } catch (err) {
        // Clear previously visible rows if permission is revoked or the request fails.
        if (active) { setResult(null); setDetail(null); setSelected(null); setError(err.message); }
      } finally {
        if (active) { setLoading(false); setRefreshing(false); timer = setTimeout(refresh, 5000); }
      }
    }
    refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [source, page, listRetry]);

  useEffect(() => {
    setDetail(null);
    setDetailError('');
    if (!source || !selected) return undefined;
    let active = true;
    apiClient.get(`/feed-review/transactions/${encodeURIComponent(selected)}`, {
      query: { source_id: source },
    }).then((response) => { if (active) setDetail(response); })
      .catch((err) => { if (active) setDetailError(err.message); });
    return () => { active = false; };
  }, [source, selected, detailRetry]);

  const title = 'Uploaded Transactions';
  if (!loading && !feedEnabled && !error) return <div className="page feed-review-page">
    <PageHeader title={title} /><p>Uploaded transactions are not available.</p>
  </div>;

  return <div className={`page feed-review-page${workspaceSource ? ' is-workspace' : ''}`}>
    <PageHeader eyebrow={workspaceSource ? 'Uploaded data' : 'Company data'} title={exceptions ? 'Exceptions' : summary ? 'Analysis Summary' : 'Uploaded Transactions'} />
    {!workspaceSource && <section className="filter-bar feed-review-toolbar" aria-label="Uploaded transaction controls">
      <SelectField label="Company file" value={source} onChange={(value) => {
        setSearchParams({ source_id: value, ...(summary ? { view: 'summary' } : exceptions ? { view: 'exceptions' } : {}) }); setPage(1); setSelected(null); setDetail(null); setModelReview(false);
      }} options={[...(!source ? [{ value: '', label: 'Choose a company file' }] : []), ...sources.map((item) => ({ value: item.id, label: `${item.id}${item.active ? '' : ' (inactive)'}` }))]} />
      {canReviewModel && <div className="feed-review-actions">
        {canReviewModel && <button type="button" className="btn btn-secondary" onClick={() => { setModelReview(!modelReview); setExceptions(false); setSummary(false); setSelected(null); }}>{modelReview ? 'Back to transactions' : 'Experimental model review'}</button>}
      </div>}
    </section>}
    {modelReview && canReviewModel && <PaymentsModelReview />}
    {exceptions && !summary && source && <FeedExceptions key={source} source={source} />}
    {summary && source && <FeedSummary key={source} source={source} compactHeader />}
    {error && <div role="alert"><p>{error}</p><button className="btn btn-secondary" onClick={() => source ? setListRetry((n) => n + 1) : setRetry((n) => n + 1)}>Retry</button></div>}
    {loading && <p className="feed-status" role="status">Loading saved results…</p>}
    {!loading && !error && !sources.length && <p>No company files are assigned to you or your team.</p>}
    {!exceptions && !summary && !(modelReview && canReviewModel) && !loading && !error && result && <section className="panel" aria-label="Feed transactions">
      <FeedCollectionState refreshing={refreshing} empty={!result.items.length}>
      <div className="table-wrap"><table className="data-table uploaded-transactions-table">
        <thead><tr><th>Record</th><th>Vendor</th><th className="numeric">Amount</th><th>Risk</th><th className="numeric">Rule Score</th><th className="numeric">AI Score</th><th>Status</th><th>Date</th></tr></thead>
        <tbody>{result.items.map((row) => <Fragment key={row.id}><tr className={row.risk_score != null && ['HIGH', 'MEDIUM'].includes(row.risk_level) ? `feed-risk-${row.risk_level.toLowerCase()}` : undefined}>
          <td data-label="Record"><button type="button" className="feed-record-link" aria-expanded={selected === row.id} aria-controls={`feed-detail-${row.id}`} onClick={() => { setDetail(null); setDetailError(''); setSelected(selected === row.id ? null : row.id); }}>{row.record_id}</button></td>
          <td data-label="Vendor"><span className="feed-vendor-name" title={row.vendor_name || 'Not provided'}>{row.vendor_name || '—'}</span></td>
          <td data-label="Amount" className="numeric">{row.amount == null ? '—' : Number(row.amount).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})} {row.currency}</td>
          <td data-label="Risk"><RiskBadge row={row} /></td>
          <td data-label="Rule Score" className="numeric"><span title={row.rule_score == null ? 'Rule score unavailable' : undefined}>{row.rule_score == null ? '—' : <Score value={row.rule_score} />}</span></td>
          <td data-label="AI Score" className="numeric"><span title={row.ai_score == null ? 'AI score unavailable' : undefined}>{row.ai_score == null ? '—' : <Score value={row.ai_score} />}</span></td>
          <td data-label="Status"><Badge tone={row.processing_status === 'COMPLETED' ? 'low' : ['FAILED','BLOCKED','REJECTED'].includes(row.processing_status) ? 'high' : 'neutral'}>{({COMPLETED:'Complete',PENDING:'Processing',PROCESSING:'Processing',FAILED:'Failed',BLOCKED:'Blocked',REJECTED:'Rejected'})[row.processing_status] || readable(row.processing_status || 'Unavailable')}</Badge></td>
          <td data-label="Date" className="feed-date"><DateTime value={row.source_date || row.transaction_timestamp} compact /></td>
        </tr>{selected === row.id && <tr className="feed-expanded-row"><td colSpan="8" id={`feed-detail-${row.id}`}>
          <Panel id="feed-evidence-heading" title="Transaction details" aria-label="Saved rule evidence" actions={<button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelected(null)}>Close details</button>}>
            {detailError && <div role="alert"><p>{detailError}</p><button className="btn btn-secondary" onClick={() => setDetailRetry(n=>n+1)}>Retry evidence</button></div>}
            {!detail && !detailError && <p role="status">Loading evidence…</p>}
            {detail && <>
              <h3>{detail.record_id}</h3>
              <dl className="feed-detail-facts"><div><dt>Vendor</dt><dd>{detail.vendor_name || 'Unavailable'}</dd></div><div><dt>Amount</dt><dd>{detail.amount ?? 'Unavailable'} {detail.currency}</dd></div><div><dt>Risk</dt><dd><RiskBadge row={detail} /> <Score value={detail.risk_score} unavailable="Not scored" /></dd></div><div><dt>Rule score</dt><dd><Score value={detail.rule_score} /></dd></div><div><dt>AI score</dt><dd><Score value={detail.ai_score} unavailable="AI score unavailable" /></dd></div><div><dt>Coverage</dt><dd>{detail.coverage ? `${detail.coverage.evaluated}/${detail.coverage.total}` : 'Not evaluated'}</dd></div></dl>
              {detail.ai_score != null && <p className="muted">Anomaly score, not fraud probability.</p>}
              {detail.ai_score != null && detail.risk_score == null && <p>Combined risk is unavailable until all five audit checks can be evaluated.</p>}
              {detail.unscored_reason && <p>Scoring reason: {detail.unscored_reason}</p>}
              <AssessmentSummary assessment={detail} /><h3>Accounting Rules Evaluation</h3><AccountingOverview rules={detail.rules} ruleScore={detail.rule_score} ruleStatus={detail.rule_status} /><ul className="feed-rule-evidence">{(detail.rules || []).map(rule=><li key={rule.rule_key}><strong>{readable(rule.rule_key)}</strong><Badge tone={rule.status === 'FAILED' ? 'high' : rule.status === 'PASSED' ? 'low' : 'neutral'}>{readable(rule.status)}</Badge><p>{rule.detail}</p>{rule.gate_reasons?.length > 0 && <p>{rule.gate_reasons.join(', ')}</p>}</li>)}</ul>
              <details className="feed-technical"><summary>Technical details</summary><dl className="feed-detail-facts"><div><dt>Source</dt><dd>{detail.source_id || source}</dd></div><div><dt>Category</dt><dd>{detail.category || 'Uncategorized'}</dd></div><div><dt>Original date</dt><dd>{detail.source_date || time(detail.transaction_timestamp)}</dd></div><div><dt>Arrival time</dt><dd>{time(detail.received_at)}</dd></div><div><dt>Processing</dt><dd>{detail.processing_status || 'Unavailable'}</dd></div><div><dt>Invoice</dt><dd>{detail.invoice_number || 'Unavailable'}</dd></div><div><dt>Evaluated</dt><dd>{time(detail.evaluated_at)}</dd></div><div><dt>Clock</dt><dd>{detail.time_basis || 'Unavailable'}</dd></div></dl>{modelCapability?.inline_diagnostics && canReviewModel && <PaymentsModelDiagnostic detail={detail} />}</details>
            </>}
          </Panel>
        </td></tr>}</Fragment>)}</tbody>
      </table></div>
      </FeedCollectionState>
      <div className="pagination-bar"><button type="button" className="btn btn-secondary btn-sm" disabled={page === 1} onClick={() => { setPage(page - 1); setSelected(null); }}>Previous</button>
        <span> Page {page} · {result.total} records </span>
        <button type="button" className="btn btn-secondary btn-sm" disabled={page * 25 >= result.total} onClick={() => { setPage(page + 1); setSelected(null); }}>Next</button></div>
    </section>}

  </div>;
}
