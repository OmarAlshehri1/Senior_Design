import { formatTimestamp } from '../utils/dateTime.js';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { businessReportsService } from '../services/businessReportsService.js';
import '../businessReports.css';
import '../reports/reports.css';
import { createBusinessReportController } from '../utils/businessReportState.js';
import { Badge, Field, Panel, Switch } from './ui/Layout.jsx';
import { EmptyState, ErrorState, LoadingState } from './RequestStateView.jsx';
import { DocIcon, DownloadIcon, SparkIcon } from './icons.jsx';
import { businessPreviewModel, businessScopeLabel, formatMoney, saveBlob, utcDayLabel } from '../reports/reportModels.js';

const DATA_CONTEXTS = Object.freeze([
  { value: 'UNVERIFIED', label: 'Source not verified', hint: 'Use when the data source has not been independently confirmed.' },
  { value: 'DEMONSTRATION', label: 'Demonstration or test data', hint: 'Findings are for workflow validation, not business conclusions.' },
  { value: 'OPERATIONAL', label: 'Operational data', hint: 'Declared by you as live business data; not independently validated.' },
]);
const CONTEXT_LABELS = Object.freeze(Object.fromEntries(DATA_CONTEXTS.map((item) => [item.value, item.label])));
const count = (value) => (Number.isFinite(value) ? value.toLocaleString('en-US') : '—');

function saveReportFile(blob, id, format) {
  saveBlob(blob, `BR-${id}.${format}`);
}

export default function BusinessReports({ typeControl = null }) {
  const [controller] = useState(() => createBusinessReportController(businessReportsService, saveReportFile));
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  // AI commentary is an opt-in enhancement; reports are complete without it.
  const [form, setForm] = useState({ day: '', dayMode: 'latest', recipient: 'Management and Audit Supervisor',
    sender: 'Continuous Auditing System — automated preparation', dataContext: 'UNVERIFIED', useGemini: false });
  const [showMemo, setShowMemo] = useState(false);
  useEffect(() => { controller.loadList(); return controller.cancel; }, [controller]);
  return <BusinessReportsView state={state} controller={controller} form={form} setForm={setForm} showMemo={showMemo} setShowMemo={setShowMemo} typeControl={typeControl} />;
}

// Document-like rendering of the saved report. Only persisted fields are shown.
export function BusinessReportPreview({ model }) {
  const total = model.metrics.total;
  const high = model.distribution.find((item) => item.level === 'HIGH')?.count ?? null;
  const scored = model.distribution.reduce((sum, item) => sum + (item.count ?? 0), 0);
  return <article className="report-document" aria-label="Report contents">
    <dl className="report-document-meta">
      {model.organization && <div><dt>Organization</dt><dd>{model.organization}</dd></div>}
      {model.recipient && <div><dt>To</dt><dd>{model.recipient}</dd></div>}
      {model.sender && <div><dt>From</dt><dd>{model.sender}</dd></div>}
      <div><dt>Scope</dt><dd>{model.scope}</dd></div>
      {model.dataContext && <div><dt>Data context</dt><dd>{CONTEXT_LABELS[model.dataContext] ?? model.dataContext}</dd></div>}
      {model.asOf && <div><dt>Follow-up status as of</dt><dd>{formatTimestamp(model.asOf, { seconds: false })}</dd></div>}
    </dl>

    <section className="report-document-section" aria-labelledby="report-overview-heading">
      <h3 id="report-overview-heading">Overview</h3>
      {total === 0 ? <p className="report-document-note">No dated transactions fall within this scope and day.</p> : <dl className="report-figures" style={{ '--figure-cols': 5 }}>
        <div><dt>Transactions</dt><dd>{count(total)}</dd></div>
        <div><dt>Evaluated</dt><dd>{count(model.metrics.evaluated)}{model.metrics.coverage !== null && <small>{model.metrics.coverage}% coverage</small>}</dd></div>
        <div className="is-high"><dt>High risk</dt><dd>{count(high)}</dd></div>
        <div><dt>Average risk score</dt><dd>{model.metrics.average !== null ? model.metrics.average.toFixed(2) : '—'}{model.metrics.average !== null && <small>out of 100</small>}</dd></div>
        <div><dt>With rule exceptions</dt><dd>{count(model.metrics.exceptions)}</dd></div>
      </dl>}
      {scored > 0 && <div className="report-risk-bar" role="img" aria-label={model.distribution.map((item) => `${item.level.toLowerCase()} risk ${item.count ?? 0}`).join(', ')}>
        {model.distribution.map((item) => item.count ? <span key={item.level} className={`is-${item.level.toLowerCase()}`} style={{ flexGrow: item.count }}>{item.level === 'HIGH' ? 'High' : item.level === 'MEDIUM' ? 'Medium' : 'Low'} {count(item.count)}</span> : null)}
      </div>}
    </section>

    {model.findings.length > 0 && <section className="report-document-section" aria-labelledby="report-findings-heading">
      <h3 id="report-findings-heading">Findings</h3>
      <ol className="finding-list">{model.findings.map((finding) => <li key={finding.id}>
        <span className="finding-id" aria-hidden="true">{finding.id}</span>
        <div>
          <strong><span className="sr-only">{finding.id}: </span>{finding.title}</strong>
          <p>{finding.text}</p>
          {finding.analysis?.recommended_review && <p className="finding-explanation">
            <span className="finding-source">{finding.analysis_source === 'GEMINI' ? 'AI-assisted commentary' : 'Suggested review'}</span>
            {finding.analysis.recommended_review}
          </p>}
        </div>
      </li>)}</ol>
    </section>}

    {model.rules.length > 0 && <section className="report-document-section" aria-labelledby="report-rules-heading">
      <h3 id="report-rules-heading">Accounting controls</h3>
      <div className="table-wrap"><table className="data-table report-rules-table">
        <thead><tr><th>Control</th><th className="numeric">Evaluated</th><th className="numeric">Failed</th><th className="numeric">Not evaluated</th></tr></thead>
        <tbody>{model.rules.map((rule) => <tr key={rule.key}>
          <td data-label="Control">{rule.name}</td><td data-label="Evaluated" className="numeric">{count(rule.evaluated)}</td>
          <td data-label="Failed" className={`numeric${rule.failed ? ' is-failed' : ''}`}>{count(rule.failed)}</td><td data-label="Not evaluated" className="numeric">{count(rule.not_evaluated)}</td>
        </tr>)}</tbody>
      </table></div>
    </section>}

    {model.recommendations.length > 0 && <section className="report-document-section" aria-labelledby="report-actions-heading">
      <h3 id="report-actions-heading">Recommended review actions</h3>
      <ol className="priority-list">{model.recommendations.map((item, index) => <li key={`${item.finding_id}-${index}`}>
        <Badge tone={item.priority === 'HIGH' ? 'high' : 'medium'}>{item.priority === 'HIGH' ? 'High' : 'Medium'}</Badge>
        <div><p>{item.action}</p><p className="muted">{item.finding_id} · {item.proposed_owner}</p></div>
      </li>)}</ol>
    </section>}

    {model.amounts.length > 0 && <section className="report-document-section" aria-labelledby="report-amounts-heading">
      <h3 id="report-amounts-heading">Recorded amounts by currency</h3>
      <ul className="report-amounts">{model.amounts.map((item) => <li key={item.currency}>
        <strong>{formatMoney(item.amount, item.currency)}</strong><span>{count(item.transactions)} transactions</span>
        {(() => { const highItem = model.highAmounts.find((entry) => entry.currency === item.currency); return highItem ? <span className="is-high">{formatMoney(highItem.amount, highItem.currency)} high risk</span> : null; })()}
      </li>)}</ul>
      <p className="report-document-note">Currencies are never combined. Recorded values are not confirmed losses.</p>
    </section>}

    {model.conclusion && <section className="report-document-section" aria-labelledby="report-conclusion-heading">
      <h3 id="report-conclusion-heading">Conclusion</h3>
      <p className="report-conclusion">{model.conclusion}</p>
    </section>}

    {(model.limitations.length > 0 || model.methodology) && <details className="inline-disclosure report-document-details">
      <summary>Method and limitations</summary>
      {model.methodology && <p>{model.methodology}</p>}
      {model.limitations.length > 0 && <ul>{model.limitations.map((item) => <li key={item}>{item}</li>)}</ul>}
      {model.terms && <p>{model.terms}</p>}
    </details>}
  </article>;
}

// Compact preview: the few numbers and charts a reader needs in seconds.
// The full document stays one click away and in every export.
export function BusinessReportSummary({ model }) {
  const high = model.distribution.find((item) => item.level === 'HIGH')?.count ?? null;
  const scored = model.distribution.reduce((sum, item) => sum + (item.count ?? 0), 0);
  const failedRules = model.rules.filter((rule) => Number.isFinite(rule.failed)).sort((a, b) => b.failed - a.failed);
  const maxFailed = Math.max(0, ...failedRules.map((rule) => rule.failed));
  if (model.metrics.total === 0) return <p className="report-document-note">No dated transactions fall within this scope and day.</p>;
  return <div className="report-summary">
    <dl className="report-summary-metrics">
      <div><dt>Transactions</dt><dd>{count(model.metrics.total)}</dd></div>
      <div><dt>Evaluated</dt><dd>{count(model.metrics.evaluated)}{model.metrics.coverage !== null && <small>{model.metrics.coverage}% coverage</small>}</dd></div>
      <div className="is-high"><dt>High risk</dt><dd>{count(high)}</dd></div>
      <div><dt>With rule exceptions</dt><dd>{count(model.metrics.exceptions)}</dd></div>
    </dl>
    <div className="report-summary-charts">
      <section aria-labelledby="report-chart-risk"><h3 id="report-chart-risk">Risk composition</h3>
        {scored > 0 ? <><div className="report-risk-bar" role="img" aria-label={model.distribution.map((item) => `${item.level.toLowerCase()} risk ${item.count ?? 0}`).join(', ')}>
          {model.distribution.map((item) => item.count ? <span key={item.level} className={`is-${item.level.toLowerCase()}`} style={{ flexGrow: item.count }} /> : null)}
        </div>
        <ul className="report-chart-legend">{model.distribution.map((item) => <li key={item.level} className={`is-${item.level.toLowerCase()}`}><span aria-hidden="true" />{item.level === 'HIGH' ? 'High' : item.level === 'MEDIUM' ? 'Medium' : 'Low'}<strong>{count(item.count)}</strong></li>)}</ul></>
          : <p className="report-document-note">No scored transactions on this day.</p>}
      </section>
      <section aria-labelledby="report-chart-controls"><h3 id="report-chart-controls">Control failures</h3>
        {failedRules.length ? <ol className="report-bars">{failedRules.map((rule) => <li key={rule.key}><span>{rule.name}</span>
          <span className="report-bar-track" aria-hidden="true"><span style={{ width: `${maxFailed ? (rule.failed / maxFailed) * 100 : 0}%` }} /></span><strong>{count(rule.failed)}</strong></li>)}</ol>
          : <p className="report-document-note">No control results recorded.</p>}
      </section>
    </div>
    {model.findings.length > 0 && <section className="report-summary-findings" aria-labelledby="report-summary-findings-heading"><h3 id="report-summary-findings-heading">Key findings</h3>
      <ul>{model.findings.slice(0, 3).map((finding) => <li key={finding.id}><strong>{finding.title}</strong></li>)}</ul>
      {model.findings.length > 3 && <p className="muted">{model.findings.length - 3} more in the full report.</p>}
    </section>}
  </div>;
}

export function BusinessReportsView({ state, controller, form, setForm, showMemo = false, setShowMemo = () => {}, typeControl = null }) {
  const { list, selected, preview, busy, errors, notice } = state;
  const detail = state.detail ?? { status: 'idle' };
  const { day = '', recipient = '', sender = '', dataContext = 'UNVERIFIED', useGemini = false } = form;
  const setField = (field, value) => setForm((current) => ({ ...current, [field]: value }));
  const previewReady = preview.status === 'success' && preview.reportId === selected?.id && list.status !== 'loading';
  const context = DATA_CONTEXTS.find((item) => item.value === dataContext) ?? DATA_CONTEXTS[0];
  const pageCount = Math.max(1, Math.ceil((list.total ?? 0) / 10));
  const specificDay = form.dayMode === 'day' || Boolean(day);
  const setSpecificDay = (value) => setForm((current) => ({ ...current, dayMode: value ? 'day' : 'latest', ...(value ? {} : { day: '' }) }));
  const model = detail.status === 'success' && detail.reportId === selected?.id ? businessPreviewModel(detail.report) : null;
  const saveHtml = () => { if (previewReady) saveBlob(new Blob([preview.html], { type: 'text/html' }), `BR-${selected.id}.html`); };

  return <div className="business-reports">
    <section className="panel report-generator" aria-labelledby="business-create-heading">
      <h2 id="business-create-heading" className="sr-only">New business report</h2>
      <form className="report-generator-form" onSubmit={(event) => { event.preventDefault(); controller.generate(specificDay ? form : { ...form, day: '' }); }} aria-busy={busy.generate}>
        {typeControl}
        <fieldset className="report-period-choice is-inline">
          <legend>Report day</legend>
          <label className="report-radio"><input type="radio" name="report-day" checked={!specificDay} onChange={() => setSpecificDay(false)} /><span>Latest day with activity</span></label>
          <label className="report-radio"><input type="radio" name="report-day" checked={specificDay} onChange={() => setSpecificDay(true)} /><span>A specific day</span></label>
          {specificDay && <Field label="Day" hint="Midnight to midnight UTC.">
            <input type="date" value={day} required onChange={(e) => setField('day', e.target.value)} />
          </Field>}
        </fieldset>
        <button className="btn btn-primary report-generate" type="submit" disabled={busy.generate} aria-busy={busy.generate}><SparkIcon aria-hidden="true" />{busy.generate ? 'Generating…' : 'Generate report'}</button>
        <details className="inline-disclosure report-settings">
          <summary>More options</summary>
          <div className="report-settings-fields">
            <Field label="Data source" hint={context.hint}>
              <select value={dataContext} onChange={(e) => setField('dataContext', e.target.value)}>{DATA_CONTEXTS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
            </Field>
            <Field label="To"><input value={recipient} required maxLength={200} onChange={(e) => setField('recipient', e.target.value)} /></Field>
            <Field label="From" hint="A label only, not a signature or approval."><input value={sender} required maxLength={200} onChange={(e) => setField('sender', e.target.value)} /></Field>
          </div>
          <Switch checked={useGemini} onChange={(value) => setField('useGemini', value)} label="Include AI-assisted commentary"
            description="Optional wording added to the Excel appendix. Figures and findings always come from the audit records." />
        </details>
      </form>
      {errors.generate && <div role="alert" className="inline-alert report-form-message">The report could not be generated. {errors.generate}</div>}
      {notice && !errors.generate && <p role="status" className="inline-status report-form-message">{notice}</p>}
    </section>

    <div className="reports-workspace">
      <div className="reports-main">
        {busy.generate ? <section className="panel report-generating" role="status" aria-live="polite">
          <span className="spinner spinner-lg" aria-hidden="true" />
          <h2>Generating report…</h2>
          <p>The server is building the report from saved audit records. It opens here when it is ready.</p>
        </section> : !selected ? <section className="panel">{list.status === 'loading' ? <LoadingState message="Loading report…" /> : <EmptyState title="No report selected." message="Generate a report or open one from Saved reports." />}</section>
          : <section className="panel report-view" aria-labelledby="report-view-heading">
            <header className="report-view-header">
              <div>
                <p className="page-eyebrow">Business report · UTC day</p>
                <h2 id="report-view-heading">{utcDayLabel(selected.period_start)}</h2>
                <div className="detail-title-row">
                  <Badge tone="info">{model?.scope ?? businessScopeLabel(selected.scope)}</Badge>
                  <Badge tone="low" dot>Ready</Badge>
                  <span className="report-draft-note" title="Saved for human review. Reports are not approved or certified in this system.">Draft for human review</span>
                </div>
              </div>
              <div className="report-view-actions" role="group" aria-label="Export report">
                <button type="button" className="btn btn-primary btn-sm business-export-button" disabled={busy.pdf} aria-busy={busy.pdf} onClick={() => controller.download('pdf')}><DownloadIcon aria-hidden="true" />{busy.pdf ? 'Downloading PDF…' : 'Download PDF'}</button>
                <button type="button" className="btn btn-secondary btn-sm business-export-button" disabled={busy.xlsx} aria-busy={busy.xlsx} onClick={() => controller.download('xlsx')}><DownloadIcon aria-hidden="true" />{busy.xlsx ? 'Downloading Excel…' : 'Download Excel'}</button>
                <button type="button" className="btn btn-secondary btn-sm business-export-button" disabled={!previewReady} onClick={saveHtml} title={previewReady ? undefined : 'Available once the formatted memo has loaded.'}><DocIcon aria-hidden="true" />Download HTML</button>
              </div>
            </header>
            {errors.pdf && <p role="alert" className="inline-alert">PDF download failed: {errors.pdf}</p>}
            {errors.xlsx && <p role="alert" className="inline-alert">Excel download failed: {errors.xlsx}</p>}
            {/* Shown outside the full report: it explains why HTML download is unavailable. */}
            {preview.status === 'error' && <div role="alert" className="inline-alert">Formatted memo unavailable. {preview.error} PDF and Excel downloads still work.<button type="button" className="btn btn-secondary btn-sm" onClick={() => controller.retryPreview()}>Retry memo</button></div>}

            {detail.status === 'loading' && detail.reportId === selected.id && <LoadingState compact message="Loading report contents…" />}
            {detail.status === 'error' && detail.reportId === selected.id && <ErrorState compact title="Report contents unavailable." message={detail.error} onRetry={() => controller.retryDetail?.()} />}
            {model && <BusinessReportSummary model={model} />}
            {model?.commentary === 'unavailable' && <p className="report-document-note">AI-assisted commentary was requested but not available for this report. The findings are complete without it.</p>}

            {model && <details className="report-full" onToggle={(event) => { if (!event.currentTarget.open) setShowMemo(false); }}>
              <summary>View full report</summary>
              <p className="muted report-view-meta">Created {formatTimestamp(selected.created_at, { seconds: false })}</p>
              <BusinessReportPreview model={model} />
              <section className="report-memo" aria-labelledby="report-memo-heading">
                <div className="report-memo-header">
                  <div><h3 id="report-memo-heading">Formatted memo</h3><p className="muted">The same memo used for the HTML export.</p></div>
                  {previewReady && <button type="button" className="btn btn-secondary btn-sm" aria-expanded={showMemo} onClick={() => setShowMemo((value) => !value)}>{showMemo ? 'Hide memo' : 'View memo'}</button>}
                </div>
                {preview.status === 'loading' && <p className="inline-status" role="status">Loading formatted memo…</p>}
                {previewReady && showMemo && <iframe className="business-report-preview" title="Formatted business report memo" sandbox="allow-same-origin" srcDoc={preview.html} />}
              </section>
            </details>}
          </section>}
      </div>

      <Panel id="business-saved-heading" title="Saved reports" flush className="reports-saved" aria-busy={list.status === 'loading'}
        description={list.status === 'success' ? `${list.total} in your scope` : 'Reports in your scope'}>
        {list.status === 'loading' && !list.refreshing && <LoadingState compact message="Loading saved reports…" />}
        {list.refreshing && <p className="inline-status report-library-status" role="status">Refreshing saved reports…</p>}
        {list.status === 'error' && <ErrorState compact title={list.unavailable ? 'Reporting integration unavailable.' : 'Saved reports could not be loaded.'} message={list.error} onRetry={() => controller.loadList()} retryLabel="Retry saved reports" />}
        {(list.status === 'success' || list.refreshing) && <>
          {!list.items.length ? <EmptyState compact title={list.total > 0 ? 'No reports on this page.' : 'No reports generated yet.'} message={list.total > 0 ? 'Go back a page or refresh.' : 'Generate a report to start the history.'} />
            : <ul className="report-library is-compact">{list.items.map((report) => {
              const isOpen = selected?.id === report.id;
              return <li key={report.id} className={isOpen ? 'is-open' : undefined}>
                <button type="button" className="report-library-item" aria-current={isOpen ? 'true' : undefined} disabled={list.status === 'loading'} onClick={() => { controller.selectId(report.id); setShowMemo(false); }}>
                  <span className="report-library-copy">
                    <strong>{utcDayLabel(report.period_start)}</strong>
                    <span>{businessScopeLabel(report.scope)} · {formatTimestamp(report.created_at, { showZone: false, seconds: false })}</span>
                  </span>
                  <span className="report-library-state">{isOpen ? 'Open' : 'Ready'}</span>
                </button>
              </li>;
            })}</ul>}
          {pageCount > 1 && <div className="report-library-pages">
            <button type="button" className="btn btn-ghost btn-sm" disabled={list.page <= 1 || list.status === 'loading'} onClick={() => controller.loadList(list.page - 1)}>Previous</button>
            <span>Page {list.page} of {pageCount}</span>
            <button type="button" className="btn btn-ghost btn-sm" disabled={list.page * 10 >= list.total || list.status === 'loading'} onClick={() => controller.loadList(list.page + 1)}>Next</button>
          </div>}
        </>}
      </Panel>
    </div>
  </div>;
}
