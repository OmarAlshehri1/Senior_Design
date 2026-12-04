import AssessmentSummary, { AccountingOverview } from '../components/AssessmentSummary.jsx';
import { useContext, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import useAuthorization from '../auth/useAuthorization.js';
import AppContext from '../context/contextStore';
import { apiClient } from '../services/apiClient.js';
import { Badge, PageHeader, Panel } from '../components/ui/Layout.jsx';
import { TransactionsTableView } from '../components/TransactionsTable.jsx';
import Pagination from '../components/Pagination.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/RequestStateView.jsx';
import { formatAmount, riskStatusPillClass } from '../components/statusUtils';
import { RefreshIcon } from '../components/icons.jsx';
import DateTime from '../components/DateTime.jsx';
import FeedExceptions from '../pages/FeedExceptions.jsx';
import FeedSummary from '../pages/FeedSummary.jsx';
import { getPageSizeChange, getTotalPages } from '../utils/pagination.js';
import SourceIndicator from './SourceIndicator.jsx';
import { adaptFeedPage, adaptFeedTransaction, UPLOADED_RULES, uploadedAssessment } from './uploadedModels.js';
import '../pages/feedReview.css';
import './workspace.css';

const MANAGERS = Object.freeze(['ADMIN', 'SUPERVISOR']);
const PROCESSING_POLL_MS = 8000;
const label = (value) => String(value).replaceAll('_', ' ').toLowerCase().replace(/^\w/, (letter) => letter.toUpperCase());
const score = (value, missing = 'Unavailable') => (value == null ? missing : `${value}/100`);

// Transactions for the active uploaded file, in the same table, badges and
// pagination as connected Transactions. Rows refresh with the shared
// application refresh and, while any row is still processing, on a short poll.
export function UploadedTransactions({ sourceId }) {
  const { dataRevision = 0 } = useContext(AppContext) ?? {};
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    let active = true;
    let timer;
    async function load() {
      if (active) setRefreshing(true);
      try {
        const value = adaptFeedPage(await apiClient.get('/feed-review/transactions', { query: { source_id: sourceId, page, page_size: pageSize } }));
        if (!active) return;
        setResult(value); setError('');
        if (value.items.some((item) => item.processing)) timer = setTimeout(load, PROCESSING_POLL_MS);
      } catch (reason) {
        // A revoked source or failed request never leaves stale rows visible.
        if (active) { setResult(null); setError(reason?.message || 'Uploaded transactions could not be loaded.'); }
      } finally { if (active) setRefreshing(false); }
    }
    load();
    return () => { active = false; clearTimeout(timer); };
  }, [sourceId, page, pageSize, revision, dataRevision]);

  const total = result?.total ?? 0;
  const totalPages = getTotalPages(total, pageSize);
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);
  return <div className="page transactions-page uploaded-transactions">
    <PageHeader title="Transactions" description="Find a payment and review its audit result."
      actions={<button type="button" className="btn btn-secondary" onClick={() => setRevision((value) => value + 1)}><RefreshIcon width={15} height={15} aria-hidden="true" />Refresh transactions</button>}>
      <SourceIndicator />
    </PageHeader>
    {selected && <UploadedTransactionDetail sourceId={sourceId} id={selected} onClose={() => setSelected(null)} />}
    <section className={`panel panel-table${refreshing && result ? ' is-refreshing' : ''}`} aria-label="Transaction results" aria-busy={!result && !error}>
      {refreshing && result && <span className="panel-refresh-bar" aria-hidden="true" />}
      {!result ? (error ? <ErrorState title="Transactions are unavailable." message={error} onRetry={() => setRevision((value) => value + 1)} /> : <LoadingState message="Loading transactions…" />)
        : result.items.length ? <TransactionsTableView transactions={result.items} highlightId={selected} onOpenTransaction={(id) => setSelected(id)} />
          : <EmptyState title="No transactions in this file." message="Processed records appear here." />}
      {result && <Pagination currentPage={page} totalPages={totalPages} pageSize={pageSize} firstItem={first} lastItem={last} totalItems={total}
        disabled={refreshing} onPageChange={(next) => { if (next >= 1 && next <= totalPages) { setPage(next); setSelected(null); } }}
        onPageSizeChange={(value) => { const next = getPageSizeChange(value); setPageSize(next.pageSize); setPage(next.page); setSelected(null); }} />}
    </section>
  </div>;
}

// Detail for one uploaded record: the same facts as a connected transaction,
// plus the file's own evidence (original date, arrival, processing state).
function UploadedTransactionDetail({ sourceId, id, onClose }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const ref = useRef(null);
  useEffect(() => {
    let active = true;
    setDetail(null); setError('');
    apiClient.get(`/feed-review/transactions/${encodeURIComponent(id)}`, { query: { source_id: sourceId } })
      .then((value) => { if (active) setDetail(value); })
      .catch((reason) => { if (active) setError(reason?.message || 'Details could not be loaded.'); });
    return () => { active = false; };
  }, [sourceId, id, retry]);
  useEffect(() => { ref.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }); }, [id]);
  const model = detail ? adaptFeedTransaction(detail) : null;
  return <div ref={ref} className="uploaded-detail-anchor"><Panel id="uploaded-detail-heading" title={model ? model.reference : 'Transaction details'} className="feed-review-detail"
    actions={<button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>Close details</button>}>
    {error ? <ErrorState compact title="Details unavailable." message={error} onRetry={() => setRetry((value) => value + 1)} />
      : !model ? <LoadingState compact message="Loading details…" />
        : <div className="feed-review-body">
          <dl className="key-values feed-review-facts">
            <div><dt>Vendor</dt><dd>{model.vendor || 'Unavailable'}</dd></div>
            <div><dt>Amount</dt><dd>{formatAmount(model.amount, model.currency)}</dd></div>
            <div><dt>Combined risk</dt><dd><span className={riskStatusPillClass(model.riskLevel ?? (model.processing ? 'Processing' : 'Not scored'))}>{model.riskLevel ?? (model.processing ? 'Processing' : 'Not scored')}</span> {score(detail.risk_score, '')}</dd></div>
            <div><dt>Rule score</dt><dd>{score(detail.rule_score)}</dd></div>
            <div><dt>AI score</dt><dd>{score(detail.ai_score, 'AI score unavailable')}</dd></div>
            <div><dt>Category</dt><dd>{model.category || 'Uncategorized'}</dd></div>
            <div><dt>Date</dt><dd>{model.timestamp ? <DateTime value={model.timestamp} /> : 'Unavailable'}</dd></div>
            <div><dt>Coverage</dt><dd>{detail.coverage ? `${detail.coverage.evaluated}/${detail.coverage.total} controls` : 'Not evaluated'}</dd></div>
          </dl>
          {detail.ai_score != null && detail.risk_score == null && <p className="muted">Combined risk is unavailable until all five controls can be evaluated.</p>}
          {detail.unscored_reason && <p className="muted">Scoring reason: {label(detail.unscored_reason)}</p>}
          <AssessmentSummary assessment={uploadedAssessment(detail)} /><section aria-labelledby="uploaded-detail-controls"><h3 id="uploaded-detail-controls" className="feed-review-subheading">Accounting Rules Evaluation</h3>
            <AccountingOverview rules={detail.rules} ruleScore={detail.rule_score} ruleStatus={detail.rule_status} /><ul className="feed-review-controls">{(detail.rules || []).map((rule) => <li key={rule.rule_key}>
              <span>{UPLOADED_RULES[rule.rule_key] ?? label(rule.rule_key)}</span>
              <Badge tone={rule.status === 'FAILED' ? 'high' : rule.status === 'PASSED' ? 'low' : 'neutral'}>{label(rule.status)}</Badge>
              {rule.detail && <p>{rule.detail}</p>}
            </li>)}</ul>
          </section>
          <details className="inline-disclosure"><summary>File evidence</summary>
            <dl className="key-values columns-2">
              <div><dt>Record</dt><dd>{detail.record_id}</dd></div><div><dt>Invoice</dt><dd>{detail.invoice_number || 'Unavailable'}</dd></div>
              <div><dt>Original date</dt><dd>{detail.source_date || 'Unavailable'}</dd></div><div><dt>Arrival</dt><dd>{detail.received_at ? <DateTime value={detail.received_at} /> : 'Unavailable'}</dd></div>
              <div><dt>Processing</dt><dd>{label(detail.processing_status || 'Unavailable')}</dd></div><div><dt>Evaluated</dt><dd>{detail.evaluated_at ? <DateTime value={detail.evaluated_at} /> : 'Unavailable'}</dd></div>
            </dl>
          </details>
        </div>}
  </Panel></div>;
}

// Uploaded exceptions are rule-flagged records with their own review state.
// They are presented as Needs Review, the same queue experience as Alerts, but
// are never stored or counted as application alerts.
export function UploadedExceptions({ sourceId }) {
  return <div className="page alerts-page uploaded-exceptions">
    <PageHeader title="Needs Review" description="Records flagged by the accounting controls in the active file.">
      <SourceIndicator />
    </PageHeader>
    <FeedExceptions key={sourceId} source={sourceId} />
  </div>;
}

// Reports for the active uploaded file: the source-scoped Analysis Summary
// (PDF/Excel/HTML). Per-record evidence exports live in Needs Review.
export function UploadedReports({ sourceId }) {
  const { effectiveRole } = useAuthorization();
  const manager = MANAGERS.includes(effectiveRole);
  return <div className="page reports-page uploaded-reports">
    <PageHeader title="Reports">
      <SourceIndicator />
    </PageHeader>
    {manager ? <FeedSummary key={sourceId} source={sourceId} compactHeader />
      : <EmptyState title="Reports require Supervisor or Admin access." message="Your uploaded records are in Transactions and Needs Review."
        action={<Link className="btn btn-secondary btn-sm" to="/alerts">Open Needs Review</Link>} />}
  </div>;
}
