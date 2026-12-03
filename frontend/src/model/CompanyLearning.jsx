import { useEffect, useRef, useState } from 'react';
import { Badge, Panel } from '../components/ui/Layout.jsx';
import { readCompanyHistory } from './companyHistory.js';

function pacedStep(signal, ms = 800) {
  return new Promise((resolve, reject) => {
    const cancel = () => { clearTimeout(timer); reject(new DOMException('Cancelled', 'AbortError')); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', cancel); resolve(); }, ms);
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
  });
}
const number = value => value.toLocaleString('en-US');
export default function CompanyLearning() {
  const [stage, setStage] = useState('idle');
  const [profile, setProfile] = useState(null);
  const [error, setError] = useState('');
  const [filename, setFilename] = useState('');
  const [inputKey, setInputKey] = useState(0);
  const [showAnalysisHelp, setShowAnalysisHelp] = useState(false);
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  const busy = ['reading','learning','preparing'].includes(stage);
  function reset() { request.current?.abort(); request.current = null; setProfile(null); setFilename(''); setError(''); setStage('idle'); setInputKey(key=>key+1); }
  async function select(file) {
    if (!file) return;
    request.current?.abort(); const controller = new AbortController(); request.current = controller;
    setProfile(null); setError(''); setFilename(file.name); setStage('reading');
    try {
      const started = performance.now();
      const result = await readCompanyHistory(file, { signal: controller.signal });
      await pacedStep(controller.signal, Math.max(0, 800 - (performance.now()-started)));
      setStage('learning'); await pacedStep(controller.signal);
      setStage('preparing'); await pacedStep(controller.signal);
      if (request.current !== controller || controller.signal.aborted) return;
      setProfile(result); setStage('ready');
    } catch (reason) {
      if (controller.signal.aborted || request.current !== controller) return;
      setError(reason instanceof RangeError ? 'This workbook is damaged. Export its transaction sheet as CSV.' : reason.message || 'The file could not be read. Try a CSV export.'); setStage('error');
    }
  }
  return <Panel id="company-learning-title" title="Learn from company history" className="company-learning">
    <div className="company-upload-row">
      <label className="company-file-label" htmlFor="company-history-file"><span>Upload historical transactions</span><input key={inputKey} id="company-history-file" type="file" accept=".csv,.xlsx" onChange={event=>select(event.target.files?.[0])} aria-describedby="company-file-help" /></label>
      <p id="company-file-help" className="muted">CSV or XLSX · up to 10 MiB · 50,000 rows</p>
    </div>
    {error && <p role="alert" className="inline-alert">{error}</p>}
    {busy && <div className="company-learning-progress" role="status" aria-live="polite" aria-busy="true">
      <span className="spinner" aria-hidden="true" /><strong>{({ reading:'Reading transactions…', learning:'Learning company patterns…', preparing:'Preparing profile…' })[stage]}</strong>
      <small>Local demonstration · steps paced for presentation</small><button type="button" className="btn btn-secondary" onClick={reset}>Cancel</button>
    </div>}
    {profile && <section className="company-profile" aria-label="Company pattern profile">
      <header className="company-profile-header"><div><Badge tone="low">Company profile ready</Badge><p className="muted company-filename">{filename}</p></div><button className="btn btn-secondary" type="button" onClick={reset}>Clear profile</button></header>
      <dl className="company-profile-metrics">
        <div><dt>Historical transactions</dt><dd>{number(profile.records)}</dd></div>
        <div><dt>Vendors learned</dt><dd>{profile.vendorCount ? number(profile.vendorCount) : 'Not provided'}</dd></div>
        <div><dt>Typical amount · median{profile.currencies.length > 1 ? ' · largest currency group' : ''}</dt><dd>{profile.currency ? `${profile.currency} ` : ''}{profile.typical.toLocaleString('en-US', {minimumFractionDigits:2,maximumFractionDigits:2})}</dd></div>
        <div><dt>Most frequent vendor</dt><dd className="company-vendor-name" title={profile.mostFrequent || undefined}>{profile.mostFrequent || 'Not provided'}</dd></div>
      </dl>
      <div className={`company-profile-charts count-${(profile.charts ?? [profile.chart]).length}`}>
        {(profile.charts ?? [profile.chart]).map((chart) => {
          const max = Math.max(...chart.items.map((row) => row.count));
          return <section key={chart.key ?? chart.title} className="company-profile-chart" aria-label={chart.title}><h3>{chart.title}</h3><ol>{chart.items.map((item) => <li key={item.name}>
            <span className="company-chart-name" title={item.name}>{item.name}</span>
            <span className="company-chart-track" aria-hidden="true"><span style={{ width: `${max ? (item.count / max) * 100 : 0}%` }} /></span>
            <strong>{number(item.count)} <span className="sr-only">{chart.unit}</span></strong></li>)}</ol></section>;
        })}
      </div>
      <details className="company-profile-details"><summary>Profile details</summary><dl className="model-facts"><div><dt>Amounts read</dt><dd>{number(profile.amountCount)}</dd></div><div><dt>Missing or invalid amounts</dt><dd>{number(profile.missingAmounts)}</dd></div><div><dt>Missing vendor</dt><dd>{number(profile.missingVendors)}</dd></div>{profile.sheet && <div><dt>Worksheet analyzed</dt><dd>{profile.sheet} · first of {profile.sheets}</dd></div>}</dl><p>Vendors are grouped without case differences. Typical amount is the median within one currency; currencies are never added together. Missing amounts are excluded from amount statistics. Excel uses saved cell values; formulas are not executed.</p><p>Columns: Amount → {profile.columns.amount}; Vendor → {profile.columns.vendor || 'not provided'}; Currency → {profile.columns.currency || 'not provided'}.</p><ul>{profile.chart.items.map(item=><li key={item.name}>{item.name}: {number(item.count)} transactions</li>)}</ul>{profile.currencies.map(group=><p key={group.currency}>{group.currency || 'Currency not provided'}: {number(group.count)} amounts · median {group.median.toLocaleString('en-US',{maximumFractionDigits:2})}</p>)}</details>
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
