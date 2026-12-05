import { useContext, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import useAuthorization from '../auth/useAuthorization.js';
import AppContext from '../context/contextStore';
import { apiClient } from '../services/apiClient.js';
import useAuthoritativeResource from '../dashboard/useAuthoritativeResource.js';
import { PageHeader } from '../components/ui/Layout.jsx';
import { FilterBar, SearchField } from '../components/ui/Filters.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/RequestStateView.jsx';
import { riskStatusPillClass } from '../components/statusUtils.js';
import { formatCount } from '../dashboard/dashboardModels.js';
import { formatMoney } from '../reports/reportModels.js';
import SourceIndicator from './SourceIndicator.jsx';
import { fetchLatestImport, importDay } from './latestImport.js';
import { uploadedVendorModel } from './uploadedModels.js';
import './workspace.css';

const MANAGERS = Object.freeze(['ADMIN', 'SUPERVISOR']);

// Vendor analysis of the uploaded file's latest import, from the server's
// read-only vendor report. Separate from the connected vendor registry.
async function loadVendors(sourceId, signal) {
  const { period, fileTotal } = await fetchLatestImport(sourceId, signal);
  const report = await apiClient.get('/feed-review/vendors', { query: { source_id: sourceId, ...period }, signal });
  return { report, period, fileTotal };
}

function RiskBar({ risk }) {
  const total = risk.low + risk.medium + risk.high + risk.unscored;
  const parts = [['high', 'High', risk.high], ['medium', 'Medium', risk.medium], ['low', 'Low', risk.low], ['unscored', 'Not scored', risk.unscored]];
  return <span className="vendor-risk">
    <span className="vendor-risk-bar" role="img" aria-label={parts.map(([, label, value]) => `${label} ${formatCount(value)}`).join(', ')}>
      {total > 0 && parts.map(([key, , value]) => value ? <span key={key} className={`is-${key}`} style={{ flexGrow: value }} /> : null)}
    </span>
    <span className="secondary-metadata">{parts.filter(([, , value]) => value).map(([, label, value]) => `${label} ${formatCount(value)}`).join(' · ') || 'No records'}</span>
  </span>;
}

export default function UploadedVendors({ sourceId }) {
  const { effectiveRole } = useAuthorization();
  const { dataRevision = 0 } = useContext(AppContext) ?? {};
  const manager = MANAGERS.includes(effectiveRole);
  const [search, setSearch] = useState('');
  const data = useAuthoritativeResource(({ signal }) => loadVendors(sourceId, signal),
    { requestKey: sourceId, refreshKey: dataRevision, enabled: manager, errorMessage: 'Uploaded vendors could not be loaded.' });
  const model = useMemo(() => uploadedVendorModel(data.data?.report), [data.data]);
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (model?.rows ?? []).filter((row) => !term || row.name.toLowerCase().includes(term) || (row.id ?? '').toLowerCase().includes(term));
  }, [model, search]);
  const period = data.data?.period ?? null;
  const fileTotal = data.data?.fileTotal ?? null;

  const header = <PageHeader title="Vendors" description="Vendors in the uploaded file, with saved risk results and records needing review.">
    <SourceIndicator />
    {period && model && <p className="dash-note uploaded-scope">Latest import ({importDay(period)}): {formatCount(model.transactions)}{fileTotal !== null && fileTotal > model.transactions ? ` of ${formatCount(fileTotal)}` : ''} records from {formatCount(model.vendorCount)} vendors.</p>}
  </PageHeader>;

  if (!manager) return <div className="page vendors-page uploaded-vendors">{header}
    <EmptyState title="Vendor analysis requires Supervisor or Admin access." message="Your uploaded records are in Transactions and Needs Review."
      action={<Link className="btn btn-secondary btn-sm" to="/alerts">Open Needs Review</Link>} /></div>;

  const summary = data.data === null ? 'Loading vendors…' : model ? `${formatCount(rows.length)} ${rows.length === 1 ? 'vendor' : 'vendors'}${search.trim() ? ' match your search' : ''}` : 'Vendors unavailable';
  return <div className="page vendors-page uploaded-vendors">
    {header}
    <FilterBar label="Vendor search" summary={summary} activeCount={search.trim() ? 1 : 0} onClear={() => setSearch('')}>
      <SearchField label="Search vendors" value={search} onChange={setSearch} placeholder="Search by vendor name or ID" />
    </FilterBar>
    <section className="panel panel-table" aria-label="Vendor results" aria-busy={data.data === null}>
      {data.data === null ? (data.status === 'error' ? <ErrorState title="Vendors could not be loaded." message={data.error} onRetry={data.retry} /> : <LoadingState message="Loading vendors…" />)
        : !model ? <ErrorState title="Vendors could not be loaded." message="The vendor report was not available." onRetry={data.retry} />
          : rows.length === 0 ? <EmptyState filtered={Boolean(search.trim())} title={search.trim() ? 'No vendors match this search.' : 'No vendors in this import.'} />
            : <div className="table-wrap"><table className="data-table vendors-table uploaded-vendors-table">
              <thead><tr><th>Vendor</th><th className="num">Transactions</th><th className="num">Total</th><th className="num">Average</th><th>Range</th><th>Risk distribution</th><th>Average risk</th><th className="num">Needs review</th></tr></thead>
              <tbody>{rows.map((row) => <tr key={row.key}>
                <td data-label="Vendor"><span className="cell-primary">{row.name}</span>{row.id && <span className="secondary-metadata reference-text">{row.id}</span>}</td>
                <td data-label="Transactions" className="num">{formatCount(row.transactions)}</td>
                <td data-label="Total" className="num">{row.total !== null ? formatMoney(row.total, row.currency ?? '') : '—'}</td>
                <td data-label="Average" className="num">{row.average !== null ? formatMoney(row.average, row.currency ?? '') : '—'}</td>
                <td data-label="Range">{row.min !== null && row.max !== null ? <span className="secondary-metadata">{formatMoney(row.min, '')} – {formatMoney(row.max, row.currency ?? '')}</span> : '—'}</td>
                <td data-label="Risk distribution"><RiskBar risk={row.risk} /></td>
                <td data-label="Average risk">{row.riskLevel ? <><span className={riskStatusPillClass(row.riskLevel)}>{row.riskLevel}</span>
                  {row.averageRisk !== null && <span className="secondary-metadata">Avg score {row.averageRisk.toFixed(2)}</span>}</> : <span className="badge badge-neutral">Not scored</span>}</td>
                <td data-label="Needs review" className="num"><strong>{formatCount(row.open)}</strong>{row.inReview + row.closed > 0 && <span className="secondary-metadata">{formatCount(row.inReview)} in review · {formatCount(row.closed)} closed</span>}
                  {row.flaggedAmount && <span className="secondary-metadata">{formatMoney(row.flaggedAmount, row.currency ?? '')} flagged</span>}</td>
              </tr>)}</tbody>
            </table></div>}
      {model && <p className="dash-note uploaded-vendors-note">Risk is the level of each vendor’s average saved risk score (Low below 50, Medium below 75, High from 75). “Needs review” counts records with a failed accounting control.
        {!model.caseData && ' Cases are not linked to uploaded records; review decisions are recorded in Needs Review.'}
        {model.truncated && ' Only the 200 largest vendor groups are listed.'}</p>}
    </section>
  </div>;
}
