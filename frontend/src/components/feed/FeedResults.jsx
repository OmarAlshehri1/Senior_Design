import { Link, useNavigate } from 'react-router-dom';
import { useWorkspace } from '../../workspace/WorkspaceProvider.jsx';

export const feedReviewPath = (source) => `/feed-review?source_id=${encodeURIComponent(source)}`;
export const readable = (value) => String(value).replaceAll('_', ' ').toLowerCase();

export function RiskBadge({ row }) {
  const level = row.risk_score == null ? null : row.risk_level;
  return <span className={`badge badge-${['HIGH', 'MEDIUM', 'LOW'].includes(level) ? level.toLowerCase() : 'neutral'} badge-risk`}>
    {level ? level[0] + level.slice(1).toLowerCase() : 'Unscored'}
  </span>;
}

export function Score({ value, unavailable = 'Unavailable' }) {
  return value == null ? unavailable : `${value}/100`;
}

export function FeedCollectionState({ loading, refreshing, error, empty, onRetry, children, name = 'transactions' }) {
  if (error) return <div role="alert"><p>{error}</p><button type="button" className="btn btn-secondary" onClick={onRetry}>Retry</button></div>;
  if (loading) return <p className="feed-status" role="status">Loading {name}…</p>;
  return <>{refreshing && <p role="status">Refreshing results…</p>}{empty ? <p>No {name} in this source and authorized scope.</p> : children}</>;
}

export function PreviewCounts({ counts }) {
  return <dl className="import-counts">{['ACCEPTED', 'PARTIAL', 'REJECTED'].map((key) => <div key={key} className={`validation-${key.toLowerCase()}`}>
    <dt>{key}</dt><dd>{counts[key] ?? 'Unavailable'}</dd>
    <small>{({ ACCEPTED: 'Mapped fields accepted', PARTIAL: 'Limited evaluation possible', REJECTED: 'Correction required' })[key]}</small>
  </div>)}</dl>;
}

export function ImportProgress({ progress, source, error, onRetry, canSummarize = false }) {
  const navigate = useNavigate();
  const { selectUploaded } = useWorkspace();
  const pending = progress?.pending;
  const finished = pending === 0;
  const needsAttention = finished && (progress.blocked > 0 || progress.rejected > 0);
  const measurable = progress?.total > 0 && progress.completed != null;
  return <section aria-label="Import progress" aria-busy={pending > 0}>
    <h2>{!progress ? 'Import received' : !finished ? 'Processing transactions' : needsAttention ? 'Processing ended · attention required' : 'Processing complete'}</h2>
    {error ? <div role="alert"><p>{error}</p><button type="button" onClick={onRetry}>Retry progress</button></div>
      : !progress ? <p role="status">Loading processing progress…</p>
        : pending > 0 ? <p role="status">Transactions are being validated and evaluated. Progress updates automatically.</p>
          : <p role="status">{needsAttention ? 'Review blocked or rejected records before considering this import complete.' : 'The server has finished processing this import.'}</p>}
    {progress && <>
      <dl className="import-counts">{['total', 'inserted', 'duplicates', 'completed', 'pending', 'blocked', 'rejected'].map((key) => <div key={key}>
        <dt>{key === 'duplicates' ? 'Duplicates / reused' : key}</dt><dd>{progress[key] ?? 'Unavailable'}</dd>
      </div>)}</dl>
      {measurable && <label className="import-progress-label">Completed {progress.completed} of {progress.total}
        <progress max={progress.total} value={progress.completed} />
      </label>}
    </>}
    <p>Completed means processing finished. Rule coverage, AI availability and combined risk depend on the recorded evidence.</p>
    <div className="import-next-actions">
      {/* Ready: make this file the active data source and return to the normal application. */}
      {finished && <button type="button" className="btn btn-primary" onClick={() => { selectUploaded(source); navigate('/'); }}>Use this data</button>}
      <Link className={`btn ${finished ? 'btn-secondary' : 'btn-primary'}`} to={feedReviewPath(source)}>{finished ? 'Review analyzed transactions' : 'Open Uploaded Transactions'}</Link>
      {/* Uploaded rows are reported per source, never in the main Business Reports. */}
      {finished && canSummarize && <Link className="btn btn-secondary" to={`${feedReviewPath(source)}&view=summary`}>Open Analysis Summary</Link>}
    </div>
  </section>;
}
