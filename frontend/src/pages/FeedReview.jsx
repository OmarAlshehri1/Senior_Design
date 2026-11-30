import { formatTimestamp } from '../utils/dateTime.js';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FeedCollectionState, RiskBadge, Score, readable } from '../components/feed/FeedResults.jsx';
import { apiClient } from '../services/apiClient.js';
import FeedExceptions from './FeedExceptions.jsx';
import FeedSummary from './FeedSummary.jsx';
import PaymentsModelReview from './PaymentsModelReview.jsx';
import PaymentsModelDiagnostic from './PaymentsModelDiagnostic.jsx';
import useAuthorization from '../auth/useAuthorization.js';
import { PageHeader, Panel } from '../components/ui/Layout.jsx';
import { SelectField } from '../components/ui/Filters.jsx';
import './feedReview.css';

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
  const viewParam = (view) => setSearchParams((current) => {
    const next = new URLSearchParams(current);
    if (view) next.set('view', view); else next.delete('view');
    return next;
  }, { replace: true });
  const [modelReview, setModelReview] = useState(false);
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

  const title = workspaceSource ? 'Transactions' : 'Feed review';
  if (!loading && !feedEnabled && !error) return <div className="page feed-review-page">
    <PageHeader title={title} /><p>Feed review is not enabled on this backend.</p>
  </div>;

  return <div className={`page feed-review-page${workspaceSource ? ' is-workspace' : ''}`}>
    {workspaceSource ? <PageHeader eyebrow="Uploaded data" title="Transactions"
      description={`Rows uploaded to ${workspaceSource}, with their saved rule, AI and combined risk results. They are reviewed here and are not copied into connected transactions.`} />
      : <><PageHeader title="Feed review" />
        <p>Company feed evidence · separate from the main Transactions and Dashboard. Scores reflect saved server results.</p></>}
    {!workspaceSource && <section className="filter-bar feed-review-toolbar" aria-label="Feed review controls">
      <SelectField label="Source" value={source} onChange={(value) => {
        setSearchParams({ source_id: value, ...(summary ? { view: 'summary' } : exceptions ? { view: 'exceptions' } : {}) }); setPage(1); setSelected(null); setDetail(null); setModelReview(false);
      }} options={[...(!source ? [{ value: '', label: 'Select an authorized source' }] : []), ...sources.map((item) => ({ value: item.id, label: `${item.id}${item.active ? '' : ' (inactive)'}` }))]} />
      <div className="feed-review-actions">
        <button type="button" className="btn btn-secondary" onClick={() => { setExceptions(!exceptions); setSummary(false); setModelReview(false); setSelected(null); viewParam(exceptions ? null : 'exceptions'); }}>{exceptions ? 'All transactions' : 'Review exceptions'}</button>
        {['ADMIN', 'SUPERVISOR'].includes(effectiveRole) && <button type="button" className="btn btn-secondary" onClick={() => { setSummary(!summary); setExceptions(false); setModelReview(false); setSelected(null); viewParam(summary ? null : 'summary'); }}>{summary ? 'Back to transactions' : 'Summary report'}</button>}
        {canReviewModel && <button type="button" className="btn btn-secondary" onClick={() => { setModelReview(!modelReview); setExceptions(false); setSummary(false); setSelected(null); }}>{modelReview ? 'Back to transactions' : 'Experimental model review'}</button>}
      </div>
    </section>}
    {modelReview && canReviewModel && <PaymentsModelReview />}
    {exceptions && !summary && source && <FeedExceptions key={source} source={source} />}
    {summary && source && <FeedSummary key={source} source={source} />}
    {error && <div role="alert"><p>{error}</p><button className="btn btn-secondary" onClick={() => source ? setListRetry((n) => n + 1) : setRetry((n) => n + 1)}>Retry</button></div>}
    {loading && <p className="feed-status" role="status">Loading saved results…</p>}
    {!loading && !error && !sources.length && <p>No feed sources are assigned to your account or active team.</p>}
    {!exceptions && !summary && !(modelReview && canReviewModel) && !loading && !error && result && <section className="panel" aria-label="Feed transactions">
      <FeedCollectionState refreshing={refreshing} empty={!result.items.length}>
      <div className="table-wrap"><table className="data-table">
        <thead><tr><th>Record</th><th>Vendor</th><th>Department / category</th><th>Amount</th><th>{workspaceSource ? 'Business date' : 'Original date'}</th>{!workspaceSource && <th>Arrival</th>}<th>Processing</th><th>Rule score</th><th>AI score</th><th>Combined risk</th><th>Risk level</th><th>Coverage</th>{!workspaceSource && <th>Evidence</th>}</tr></thead>
        <tbody>{result.items.map((row) => <tr key={row.id} className={row.risk_score != null && ['HIGH', 'MEDIUM'].includes(row.risk_level) ? `feed-risk-${row.risk_level.toLowerCase()}` : undefined}>
          <td data-label="Record"><button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelected(row.id)}>{row.record_id}</button></td><td data-label="Vendor">{row.vendor_name || 'Unavailable'}</td>
          <td data-label="Department / category">{row.category || 'Uncategorized'}</td>
          <td data-label="Amount">{row.amount ?? 'Unavailable'} {row.currency}</td>
          <td data-label="Original date">{row.source_date || time(row.transaction_timestamp)}</td>{!workspaceSource && <td data-label="Arrival">{time(row.received_at)}</td>}
          <td data-label="Processing">{row.processing_status || 'Unavailable'}</td>
          <td data-label="Rule score"><Score value={row.rule_score} /></td>
          <td data-label="AI score"><Score value={row.ai_score} unavailable="AI score unavailable" /></td>
          <td data-label="Combined risk"><Score value={row.risk_score} unavailable="Not scored" /></td>
          <td data-label="Risk level"><RiskBadge row={row} /></td>
          <td data-label="Coverage">{row.coverage ? `${row.coverage.evaluated}/${row.coverage.total}` : 'Not evaluated'}</td>
          {!workspaceSource && <td data-label="Evidence"><button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelected(row.id)}>Details</button></td>}
        </tr>)}</tbody>
      </table></div>
      </FeedCollectionState>
      <div className="pagination-bar"><button type="button" className="btn btn-secondary btn-sm" disabled={page === 1} onClick={() => { setPage(page - 1); setSelected(null); }}>Previous</button>
        <span> Page {page} · {result.total} records </span>
        <button type="button" className="btn btn-secondary btn-sm" disabled={page * 25 >= result.total} onClick={() => { setPage(page + 1); setSelected(null); }}>Next</button></div>
    </section>}
    {selected && <Panel id="feed-evidence-heading" title="Rule evidence" aria-label="Saved rule evidence"
      actions={<button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelected(null)}>Close details</button>}>
      {detailError && <div role="alert"><p>{detailError}</p><button className="btn btn-secondary" onClick={() => setDetailRetry((n) => n + 1)}>Retry evidence</button></div>}
      {!detail && !detailError && <p role="status">Loading evidence…</p>}
      {detail && <>
        <h3>{detail.record_id}</h3>
        <p>Source: {detail.source_id || source} · Vendor: {detail.vendor_name || 'Unavailable'} · Amount: {detail.amount ?? 'Unavailable'} {detail.currency}</p>
        <p>Business date: {detail.source_date || time(detail.transaction_timestamp)} · Received: {time(detail.received_at)}</p>
        <p>Processing: {detail.processing_status || 'Unavailable'} · Coverage: {detail.coverage ? `${detail.coverage.evaluated}/${detail.coverage.total}` : 'Not evaluated'}</p>
        <p>Rule score: <Score value={detail.rule_score} /> · <RiskBadge row={detail} /></p>
        <p>Department / category: {detail.category || 'Uncategorized'}</p>
        <p>Invoice: {detail.invoice_number || 'Unavailable'} · Evaluated: {time(detail.evaluated_at)}</p>
        <p>Clock: {detail.time_basis || 'Unavailable'} · Combined risk: <Score value={detail.risk_score} unavailable="Not scored" /></p>
        <p>AI anomaly score: <Score value={detail.ai_score} unavailable="AI score unavailable" /></p>
        {detail.ai_score != null && <p>The AI score shows how unusual this payment is compared with its reference history. It is not a probability of fraud.</p>}
        {detail.ai_score != null && detail.risk_score == null && <p>Combined risk is unavailable until all five audit checks can be evaluated.</p>}
        {detail.unscored_reason && <p>Scoring reason: {detail.unscored_reason}</p>}
        {modelCapability?.inline_diagnostics && canReviewModel && <PaymentsModelDiagnostic detail={detail} />}
        <ul>{(detail.rules || []).map((rule) => <li key={rule.rule_key}>
          {readable(rule.rule_key)}: <strong>{rule.status}</strong> {rule.detail} {rule.gate_reasons?.join(', ')}
        </li>)}</ul>
      </>}
    </Panel>}
  </div>;
}
