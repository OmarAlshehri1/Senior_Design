import { useState, useSyncExternalStore } from 'react';
import { Badge, Panel } from '../components/ui/Layout.jsx';
import { companyAnalysisSession } from './companyAnalysisSession.js';

const stages = ['Reading the Excel workbook', 'Validating and parsing transactions', 'Identifying vendors', 'Calculating vendor historical averages and ranges', 'Analyzing categories and spending patterns', 'Calculating company-level insights', 'Preparing the final company profile'];
const number = value => Number(value ?? 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
function VendorDiscovery({ vendors, complete }) {
  return <div className="company-vendor-discovery" aria-label="Vendor historical profiles">{vendors.map(vendor => <article key={vendor.name}>
    <strong>{vendor.name}</strong><span>{number(vendor.count)} transactions{complete ? '' : ' processed'}</span>
    {Object.entries(vendor.currencies).map(([currency, group]) => <small key={currency}>{currency || 'Currency not provided'} · Average {number(group.average)} · Observed range {number(group.min)}–{number(group.max)}</small>)}
    {!complete && <span className="company-vendor-pending"><span className="live-spinner" aria-hidden="true" /> Reading remaining transactions</span>}
  </article>)}</div>;
}
export default function CompanyLearning() {
  const { stage, profile, error, filename, progress } = useSyncExternalStore(companyAnalysisSession.subscribe, companyAnalysisSession.getSnapshot, companyAnalysisSession.getSnapshot);
  const [inputKey, setInputKey] = useState(0);
  const [showAnalysisHelp, setShowAnalysisHelp] = useState(false);
  const busy = stage === 'analyzing';
  function reset() { companyAnalysisSession.clear(); setInputKey(key=>key+1); }
  const select = file => companyAnalysisSession.select(file);
  return <Panel id="company-learning-title" title="Learn from company history" className="company-learning">
    <div className="company-upload-row">
      <label className="company-file-label" htmlFor="company-history-file"><span>Upload historical transactions</span><input key={inputKey} id="company-history-file" type="file" accept=".csv,.xlsx" onChange={event=>select(event.target.files?.[0])} /></label>

    </div>
    {error && <p role="alert" className="inline-alert">{error}</p>}
    {busy && <section className="company-learning-progress" aria-label="Company analysis progress" aria-busy="true">
      <div role="status" aria-live="polite"><strong>{stages[Math.min(progress?.stage ?? 0, 6)]}…</strong><p>{number(Math.min(progress?.stage ?? 0, 7))} of 7 stages completed</p></div>
      <progress max={7} value={progress?.stage === 3 && progress.total ? 3 + progress.processed / progress.total : progress?.stage ?? 0} aria-label="Completed analysis work" />
      <ol>{stages.map((name, index) => <li key={name}>{index < (progress?.stage ?? 0) ? '✓ ' : ''}{name}</li>)}</ol>
      <dl className="company-profile-metrics">
        <div><dt>Transactions processed</dt><dd>{number(progress?.processed)}{progress?.total != null ? ` / ${number(progress.total)}` : ''}</dd></div>
        <div><dt>Vendors identified</dt><dd>{number(progress?.vendors?.length)}</dd></div>
        <div><dt>Categories identified</dt><dd>{number(progress?.categoryCount)}</dd></div>
        <div><dt title="Profile checks: amount, vendor and currency. Accounting controls are evaluated separately.">Successfully validated rows</dt><dd>{number(progress?.validated)}</dd></div>
        <div><dt>Rows requiring attention</dt><dd>{number(progress?.attention)}</dd></div>
        <div><dt>Missing vendor</dt><dd>{number(progress?.missingVendors)}</dd></div>
      </dl>
      {progress?.totals?.map(group => <p key={group.currency}>Total {group.currency || '(currency not provided)'} {number(group.total)}</p>)}
      <VendorDiscovery vendors={progress?.vendors ?? []} complete={false} />
      <button type="button" className="btn btn-secondary" onClick={reset}>Cancel</button>
    </section>}
    {profile && <section className="company-profile" aria-label="Company pattern profile">
      <header className="company-profile-header"><div><Badge tone="low">Company profile ready</Badge><p className="muted company-filename">{filename}</p></div><button className="btn btn-secondary" type="button" onClick={reset}>Clear profile</button></header>
      <dl className="company-profile-metrics">
        <div><dt>Historical transactions</dt><dd>{number(profile.records)}</dd></div>
        <div><dt>Vendors learned</dt><dd>{profile.vendorCount ? number(profile.vendorCount) : 'Not provided'}</dd></div>
        <div><dt>Typical amount · median{profile.currencies.length > 1 ? ' · largest currency group' : ''}</dt><dd>{profile.currency ? `${profile.currency} ` : ''}{profile.typical.toLocaleString('en-US', {minimumFractionDigits:2,maximumFractionDigits:2})}</dd></div>
        <div><dt>Most frequent vendor</dt><dd className="company-vendor-name" title={profile.mostFrequent || undefined}>{profile.mostFrequent || 'Not provided'}</dd></div>
      </dl>
      <p role="status">Analysis complete · 7 of 7 stages completed.</p>
      {profile.currencies.map(group => <p key={group.currency}>Total {group.currency || '(currency not provided)'} {number(group.total)}</p>)}
      <details><summary>Vendor historical averages and ranges · {number(profile.vendorCount)} vendors</summary><VendorDiscovery vendors={profile.vendors} complete /></details>
      <div className={`company-profile-charts count-${(profile.charts ?? [profile.chart]).length}`}>
        {(profile.charts ?? [profile.chart]).map((chart) => {
          const max = Math.max(...chart.items.map((row) => row.count));
          return <section key={chart.key ?? chart.title} className="company-profile-chart" aria-label={chart.title}><h3>{chart.title}</h3><ol>{chart.items.map((item) => <li key={item.name}>
            <span className="company-chart-name" title={item.name}>{item.name}</span>
            <span className="company-chart-track" aria-hidden="true"><span style={{ width: `${max ? (item.count / max) * 100 : 0}%` }} /></span>
            <strong>{number(item.count)} <span className="sr-only">{chart.unit}</span></strong></li>)}</ol></section>;
        })}
      </div>
      <details className="company-profile-details"><summary>Profile details</summary><dl className="model-facts"><div><dt title="Profile checks: amount, vendor and currency. Accounting controls are evaluated separately.">Successfully validated rows</dt><dd>{number(profile.validatedRows)}</dd></div><div><dt>Rows requiring attention</dt><dd>{number(profile.attentionRows)}</dd></div><div><dt>Amounts read</dt><dd>{number(profile.amountCount)}</dd></div><div><dt>Missing or invalid amounts</dt><dd>{number(profile.missingAmounts)}</dd></div><div><dt>Missing vendor</dt><dd>{number(profile.missingVendors)}</dd></div>{profile.sheet && <div><dt>Worksheet analyzed</dt><dd>{profile.sheet} · first of {profile.sheets}</dd></div>}</dl><p>Profile validation checks amounts, vendor names and currencies; accounting controls are evaluated separately. Vendors are grouped without case differences. Typical amount is the median within one currency; currencies are never added together. Missing amounts are excluded from amount statistics. Excel uses saved cell values; formulas are not executed.</p><p>Columns: Amount → {profile.columns.amount}; Vendor → {profile.columns.vendor || 'not provided'}; Currency → {profile.columns.currency || 'not provided'}.</p><ul>{profile.chart.items.map(item=><li key={item.name}>{item.name}: {number(item.count)} transactions</li>)}</ul>{profile.currencies.map(group=><p key={group.currency}>{group.currency || 'Currency not provided'}: {number(group.count)} amounts · median {group.median.toLocaleString('en-US',{maximumFractionDigits:2})}</p>)}</details>
    </section>}
    <div className="company-analysis-note">
      <small>Company profile analysis</small>
      <span className="company-analysis-help" onMouseEnter={() => setShowAnalysisHelp(true)} onMouseLeave={() => setShowAnalysisHelp(false)}>
        <button type="button" className="company-analysis-info" aria-label="About company profile analysis" aria-describedby="company-analysis-tooltip"
          onFocus={() => setShowAnalysisHelp(true)} onBlur={() => setShowAnalysisHelp(false)} onClick={() => setShowAnalysisHelp(true)}
          onKeyDown={event => { if (event.key === 'Escape') setShowAnalysisHelp(false); }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v6m0-10v1" /></svg>
        </button>
        <span id="company-analysis-tooltip" className="company-analysis-tooltip" role="tooltip" data-visible={showAnalysisHelp}>Analyzes company patterns in this browser. The active AI model remains unchanged; this upload does not retrain it.</span>
      </span>
    </div>
  </Panel>;
}
