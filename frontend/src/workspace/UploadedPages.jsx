import { Link } from 'react-router-dom';
import useAuthorization from '../auth/useAuthorization.js';
import { PageHeader } from '../components/ui/Layout.jsx';
import FeedExceptions from '../pages/FeedExceptions.jsx';
import FeedSummary from '../pages/FeedSummary.jsx';
import '../pages/feedReview.css';
import './workspace.css';

const MANAGERS = Object.freeze(['ADMIN', 'SUPERVISOR']);

// Feed exceptions are rule-flagged uploaded rows with their own review state.
// They are deliberately not called alerts: no application alert exists for them.
export function UploadedExceptions({ sourceId }) {
  return <div className="page feed-review-page uploaded-exceptions">
    <PageHeader eyebrow="Uploaded data" title="Exceptions"
      description="Rule exceptions for this company file." />
    <FeedExceptions key={sourceId} source={sourceId} />
  </div>;
}

// Reports for the uploaded population: the source-scoped Feed Summary
// (PDF/XLSX/HTML) and per-exception evidence exports.
export function UploadedReports({ sourceId }) {
  const { effectiveRole } = useAuthorization();
  const manager = MANAGERS.includes(effectiveRole);
  return <div className="page uploaded-reports">
    <PageHeader eyebrow="Uploaded data" title="Reports"
      description="Reports for this company file." />
    <details className="panel uploaded-report-guide" aria-label="Available uploaded-data reports"><summary>Report options &amp; formats</summary>
      <dl className="key-values columns-2">
        <div><dt>Analysis Summary</dt><dd>Processing, control outcomes, departments, currencies and exception review for this source. Download as PDF, Excel or HTML.</dd></div>
        <div><dt>Exception evidence export</dt><dd>Open an exception in <Link to="/alerts">Exceptions</Link>, then export its evidence as PDF, Excel or HTML{manager ? '.' : ' (Supervisors and Admins).'}</dd></div>
      </dl>
    </details>
    {manager ? <FeedSummary key={sourceId} source={sourceId} />
      : <p className="muted">Analysis Summary requires Supervisor or Admin access. Your uploaded records are in <Link to="/transactions">Transactions</Link> and <Link to="/alerts">Exceptions</Link>.</p>}
  </div>;
}
