import DateTime from '../components/DateTime.jsx';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { DownloadIcon, SparkIcon } from '../components/icons';
import SourceIndicator from '../workspace/SourceIndicator.jsx';
import { displayValue, formatAmount, formatScore, riskStatusPillClass } from '../components/statusUtils';
import usePagedResource from '../hooks/usePagedResource.js';
import CollectionPagination from '../components/CollectionPagination.jsx';
import useApp from '../context/useApp';
import { reportsService } from '../services/reportsService';
import useAuthorization from '../auth/useAuthorization.js';
import { Badge, Field, PageHeader, Panel } from '../components/ui/Layout.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/RequestStateView.jsx';
import { transactionReference } from '../utils/presentation.js';
import { REPORT_TYPES, reportStatusLabel, reportStatusTone, reportTypesFor, saveBlob, utcDayLabel } from '../reports/reportModels.js';
import '../businessReports.css';
import '../reports/reports.css';

const BusinessReports = lazy(() => import('../components/BusinessReports.jsx'));

// Application reports never include uploaded rows. Each uploaded file has its
// own Analysis Summary, shown on this page when that file is the active data source.
export function ReportTypePicker({ types, active, onSelect }) {
  if (types.length < 2) return null;
  return <div className="report-type-control" role="group" aria-label="Report type">
    <span className="report-type-label">Report type</span>
    <span className="report-type-options">{types.map((type) => <button key={type.key} type="button" className={`report-type-option${active === type.key ? ' is-active' : ''}`}
      aria-pressed={active === type.key} title={type.summary} onClick={() => onSelect(type.key)}>{type.title}</button>)}</span>
  </div>;
}

export default function Reports() {
  const { effectiveRole } = useAuthorization();
  const types = reportTypesFor(effectiveRole).filter((type) => type.key !== 'feed');
  const [params, setParams] = useSearchParams();
  const requested = params.get('type');
  const active = types.some((type) => type.key === requested) ? requested : types[0]?.key ?? null;
  const select = (key) => setParams((current) => { const next = new URLSearchParams(current); next.set('type', key); return next; }, { replace: true });
  const typeControl = <ReportTypePicker types={types} active={active} onSelect={select} />;

  return <div className="page reports-page">
    <PageHeader title="Reports"><SourceIndicator /></PageHeader>
    {!types.length ? <EmptyState title="No reports are available for your role." message="Report generation is limited to Admin and Supervisor accounts." />
      : <>
        {active === REPORT_TYPES.BUSINESS.key && <Suspense fallback={<section className="panel"><LoadingState message="Loading business reports…" /></section>}><BusinessReports typeControl={typeControl} /></Suspense>}
        {active === REPORT_TYPES.DAILY.key && <DailyReports typeControl={typeControl} />}
      </>}
  </div>;
}

function ScheduleStatus() {
  const [schedule, setSchedule] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    reportsService.getSchedule({ signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted && typeof value?.enabled === 'boolean') setSchedule(value); })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  if (!schedule) return null;
  return <p className="report-schedule"><span className={`report-schedule-dot${schedule.enabled ? ' is-on' : ''}`} aria-hidden="true" />Automatic daily generation is {schedule.enabled ? 'on' : 'off'}.</p>;
}

// Admin operational summary: one organization-wide UTC day, Excel export.
function DailyReports({ typeControl = null }) {
  const { showNotification } = useApp();
  const collection = usePagedResource(reportsService.list);
  const reports = collection.items;
  const [selectedId, setSelectedId] = useState(null);
  const [generated, setGenerated] = useState(null);
  const [dayMode, setDayMode] = useState('latest');
  const [day, setDay] = useState('');
  const [generating, setGenerating] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [actionError, setActionError] = useState(null);
  const [downloadError, setDownloadError] = useState(null);
  const report = reports.find((item) => item.id === selectedId) ?? (generated?.id === selectedId ? generated : null) ?? reports[0] ?? null;
  const loading = collection.status === 'loading' && !collection.items.length;

  const download = async () => {
    if (!report?.id || downloading) return;
    setDownloading(true); setDownloadError(null);
    try { saveBlob(await reportsService.downloadExcel(report.id), `${report.id}.xlsx`); }
    catch (error) { setDownloadError(error instanceof Error ? error.message : 'The report could not be downloaded.'); }
    finally { setDownloading(false); }
  };
  const generate = async (event) => {
    event.preventDefault();
    if (generating) return;
    setGenerating(true); setActionError(null);
    try {
      const created = dayMode === 'day' ? await reportsService.generateForDay(day) : await reportsService.generateLatest();
      if (!created?.id) throw new Error('The generated report response was invalid.');
      setGenerated(created); setSelectedId(created.id);
      await collection.resource.setPage(1);
      showNotification('Daily audit summary generated.', 'success');
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'The report could not be generated.');
    } finally { setGenerating(false); }
  };

  return <div className="business-reports daily-reports">
    <section className="panel report-generator" aria-labelledby="daily-create-heading">
      <h2 id="daily-create-heading" className="sr-only">New daily summary</h2>
      <form className="report-generator-form" onSubmit={generate} aria-busy={generating}>
        {typeControl}
        <fieldset className="report-period-choice is-inline">
          <legend>Summary day</legend>
          <label className="report-radio"><input type="radio" name="daily-day" checked={dayMode === 'latest'} onChange={() => setDayMode('latest')} /><span>Latest day with activity</span></label>
          <label className="report-radio"><input type="radio" name="daily-day" checked={dayMode === 'day'} onChange={() => setDayMode('day')} /><span>A specific day</span></label>
          {dayMode === 'day' && <Field label="Day" hint="Midnight to midnight UTC."><input type="date" value={day} required onChange={(event) => setDay(event.target.value)} /></Field>}
        </fieldset>
        <button type="submit" className="btn btn-primary report-generate" disabled={generating} aria-busy={generating}><SparkIcon aria-hidden="true" />{generating ? 'Generating…' : 'Generate summary'}</button>
        <ScheduleStatus />
      </form>
      {actionError && <div role="alert" className="inline-alert report-form-message">The summary could not be generated. {actionError}</div>}
    </section>

    <div className="reports-workspace">
      <div className="reports-main">
        {generating ? <section className="panel report-generating" role="status" aria-live="polite">
          <span className="spinner spinner-lg" aria-hidden="true" /><h2>Generating summary…</h2><p>The server is totaling the day&apos;s saved audit records.</p>
        </section> : !report ? <section className="panel">{loading ? <LoadingState message="Loading summary…" /> : <EmptyState title="No summary selected." message="Generate a summary or open one from Saved summaries." />}</section>
          : <DailyReportView report={report} downloading={downloading} downloadError={downloadError} onDownload={download} />}
      </div>
      <Panel id="daily-saved-heading" title="Saved summaries" flush className="reports-saved" aria-busy={collection.status === 'loading'}
        description={collection.status === 'success' ? `${collection.total} saved` : 'Organization daily summaries'}>
        {loading ? <LoadingState compact message="Loading saved summaries…" />
          : collection.status === 'error' ? <ErrorState compact title="Saved summaries could not be loaded." message={collection.error} onRetry={() => collection.resource.load()} />
            : !reports.length ? <EmptyState compact title="No summaries generated yet." message="Generate a summary to start the history." />
              : <ul className="report-library is-compact">{reports.map((item) => {
                const isOpen = report?.id === item.id;
                return <li key={item.id} className={isOpen ? 'is-open' : undefined}>
                  <button type="button" className="report-library-item" aria-current={isOpen ? 'true' : undefined} onClick={() => { setSelectedId(item.id); setDownloadError(null); }}>
                    <span className="report-library-copy"><strong>{utcDayLabel(item.periodStart)}</strong><span>{item.completedAt ? <>Completed <DateTime value={item.completedAt} /></> : 'Not completed'}</span></span>
                    <span className="report-library-state">{reportStatusLabel(item.status)}</span>
                  </button>
                </li>;
              })}</ul>}
        {collection.status !== 'error' && <CollectionPagination collection={collection} itemLabel="saved summaries" disabled={generating} />}
      </Panel>
    </div>
  </div>;
}

export function DailyReportView({ report, downloading = false, downloadError = null, onDownload }) {
  const summary = report.dailySummary;
  const figures = [
    ['Transactions', summary.totalTransactions], ['Evaluated', summary.transactionsEvaluated], ['High risk', summary.highRiskTransactions, 'is-high'],
    ['Active alerts', summary.activeAlerts],
  ];
  const ready = report.status === 'COMPLETED';
  return <section className="panel report-view" aria-labelledby="daily-report-heading">
    <header className="report-view-header">
      <div>
        <p className="page-eyebrow">Daily audit summary · UTC day</p>
        <h2 id="daily-report-heading">{utcDayLabel(report.periodStart)}</h2>
        <div className="detail-title-row"><Badge tone="info">Organization</Badge><Badge tone={reportStatusTone(report.status)} dot>{reportStatusLabel(report.status)}</Badge>
          {report.reportVersion && <span className="muted report-view-meta">Version {report.reportVersion}</span>}</div>
        {report.completedAt && <p className="muted report-view-meta">Completed <DateTime value={report.completedAt} /></p>}
      </div>
      <div className="report-view-actions" role="group" aria-label="Export summary">
        {ready && <button type="button" className="btn btn-primary btn-sm" disabled={downloading} aria-busy={downloading} onClick={onDownload}><DownloadIcon aria-hidden="true" />{downloading ? 'Downloading Excel…' : 'Download Excel'}</button>}
      </div>
    </header>
    {downloadError && <p role="alert" className="inline-alert">Excel download failed: {downloadError}</p>}
    <div className="report-summary">
      <h3 id="daily-summary-heading" className="sr-only" tabIndex="-1">Daily totals</h3>
      <dl className="report-summary-metrics">{figures.map(([label, value, tone]) => <div key={label} className={tone}><dt>{label}</dt><dd>{typeof value === 'number' ? value.toLocaleString('en-US') : value}</dd></div>)}</dl>
    </div>
    <details className="report-full"><summary>View full summary</summary>
    <article className="report-document" aria-label="Summary contents">
      <p className="muted">Average risk score: {summary.averageRiskScore === null ? 'Not available' : summary.averageRiskScore} · Reviewed alerts: {summary.reviewedAlerts.toLocaleString('en-US')}</p>
      <div className="report-document-columns">
        <section className="report-document-section" aria-labelledby="risk-distribution-heading">
          <h3 id="risk-distribution-heading">Risk distribution</h3>
          <ul className="distribution-legend">{report.riskDistribution.map((risk) => <li key={risk.key} className={`is-${risk.key}`}><span aria-hidden="true" />{risk.label}<strong>{risk.count.toLocaleString('en-US')} · {risk.percentage}%</strong></li>)}</ul>
        </section>
        <section className="report-document-section" aria-labelledby="alert-summary-heading">
          <h3 id="alert-summary-heading">Alerts</h3>
          <ul className="distribution-legend">{[['Total', report.alertSummary.total], ['Active', report.alertSummary.active], ['Reviewed', report.alertSummary.reviewed], ['High risk', report.alertSummary.high], ['Medium risk', report.alertSummary.medium]]
            .map(([label, value]) => <li key={label}>{label}<strong>{value.toLocaleString('en-US')}</strong></li>)}</ul>
        </section>
      </div>
      <section className="report-document-section" aria-labelledby="rule-summary-heading">
        <h3 id="rule-summary-heading">Rule violations</h3>
        {report.ruleSummary.length ? <ul className="report-rule-violations">{report.ruleSummary.map((rule) => <li key={rule.id}>
          <span>{displayValue(rule.name)}</span><strong>{rule.violationCount.toLocaleString('en-US')}</strong>
        </li>)}</ul> : <p className="report-document-note">No rule violations were recorded for this day.</p>}
      </section>
      <section className="report-document-section" aria-labelledby="high-risk-heading">
        <h3 id="high-risk-heading">High-risk transactions</h3>
        {report.highRiskTransactions.length ? <LegacyReportTransactions transactions={report.highRiskTransactions} />
          : <p className="report-document-note">No high-risk transactions in this summary.</p>}
      </section>
    </article>
    </details>
  </section>;
}

export function LegacyReportTransactions({ transactions }) {
  return (
    <div className="report-transactions-wrap">
      <table className="data-table report-transactions-table">
        <thead>
          <tr>
            <th>Transaction ID</th>
            <th>Vendor</th>
            <th>Amount</th>
            <th>Risk Score</th>
            <th>Risk Level</th>
          </tr>
        </thead>
        <tbody>
          {transactions.map((transaction) => (
            <tr key={transaction.id}>
              <td data-label="Transaction ID"><Link to={`/transactions/${transaction.id}`} title={transaction.id}>{transactionReference(transaction.id)}</Link></td>
              <td data-label="Vendor">{displayValue(transaction.vendor)}</td>
              <td data-label="Amount">{formatAmount(transaction.amount, transaction.currency)}</td>
              <td data-label="Risk Score">{formatScore(transaction.riskScore)}</td>
              <td data-label="Risk Level"><span className={riskStatusPillClass('High Risk')}>High Risk</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
