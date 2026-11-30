import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import useAuthorization from '../auth/useAuthorization.js';
import useOverlayFocus from '../accessibility/useOverlayFocus.js';
import { Badge } from './ui/Layout.jsx';
import { canRunLiveTransaction, emptyLiveTransaction, LIVE_EXAMPLES, LIVE_RULES, liveTransactionPayload, liveTransactionError, liveTransactionService, newLiveTransactionId } from '../services/liveTransaction.js';
import './liveTransaction.css';

const score = (value, missing = 'Unavailable') => value == null ? missing : `${value}/100`;
const label = (value) => value == null ? 'Unavailable' : String(value).replaceAll('_', ' ');

export function LiveTransactionResult({ transaction: tx, responseTimeMs, alertLatencyMs }) {
  const latency = tx.latency_ms ?? alertLatencyMs;
  const risk = tx.risk_score == null ? null : tx.risk_level;
  const tone = ['LOW', 'MEDIUM', 'HIGH'].includes(risk) ? risk.toLowerCase() : 'neutral';
  return <div className="live-result">
    <div className={`live-risk live-risk-${tone}`}>
      <span>Combined risk</span><strong>{score(tx.risk_score, 'Not scored')}</strong><Badge tone={tone}>{risk || 'Unscored'}</Badge>
    </div>
    <p className="live-time">API response time: {(responseTimeMs / 1000).toFixed(2)} s <small>Browser-measured request time</small></p>
    {latency != null && <p>Alert creation latency: {latency} ms <small>Backend-derived</small></p>}
    <dl className="live-result-facts">
      <div><dt>Transaction reference</dt><dd>{tx.id}</dd></div>
      <div><dt>Vendor</dt><dd>{tx.vendor_name ?? 'Unavailable'}</dd></div>
      <div><dt>Amount / currency</dt><dd>{tx.amount ?? 'Unavailable'} {tx.currency}</dd></div>
      <div><dt>Data quality</dt><dd>{label(tx.data_quality_status)}</dd></div>
      <div><dt>Rule status</dt><dd>{label(tx.rule_status)}</dd></div>
      <div><dt>Vendor monitoring</dt><dd>{label(tx.vendor_monitoring_status)}</dd></div>
    </dl>
    {tx.missing_fields?.length > 0 && <p>Missing fields: {tx.missing_fields.map(label).join(', ')}</p>}
    <div className="live-score-grid" aria-label="Returned scores">
      <div><span>Rule score · 60%</span><strong>{score(tx.rule_score)}</strong></div>
      <div><span>Anomaly-model score · 40%</span><strong>{score(tx.ai_score, 'AI score unavailable')}</strong></div>
      <div><span>Combined risk score</span><strong>{score(tx.risk_score, 'Not scored')}</strong></div>
    </div>
    {tx.rule_score != null && tx.ai_score != null && <p>60% Rule Score + 40% AI Score → Combined Risk. The combined score above is the saved server result.</p>}
    {tx.ai_score == null && <p>AI score unavailable{tx.unscored_reason || tx.ai_unavailable_reason ? `: ${tx.unscored_reason || tx.ai_unavailable_reason}` : '.'}</p>}
    {tx.risk_score == null && <p>Combined risk is unavailable. Missing analysis is never treated as a zero score.</p>}
    <h3>Accounting controls</h3>
    <ul className="live-rule-list">{Object.entries(LIVE_RULES).map(([key, name]) => {
      const rule = tx.rule_results?.find((item) => item.rule_key === key);
      return <li key={key}><details><summary tabIndex={0}><span>{name}</span><Badge tone={rule?.status === 'FAILED' ? 'medium' : rule?.status === 'PASSED' ? 'low' : 'neutral'}>{label(rule?.status)}</Badge></summary>
        <p>{rule?.detail || 'No additional detail was returned.'}</p>
        {rule?.evidence?.gate_reasons?.length > 0 && <p>Evaluation reasons: {rule.evidence.gate_reasons.map(label).join(', ')}</p>}
      </details></li>;
    })}</ul>
    {tx.explanation && <details><summary tabIndex={0}>Risk explanation</summary><p>{typeof tx.explanation === 'string' ? tx.explanation : tx.explanation.summary || 'No summary was returned.'}</p></details>}
    <p>Transaction saved. Authorized application data is being refreshed; alerts appear only if created by the server.</p>
    <Link className="btn btn-secondary" to={`/transactions/${encodeURIComponent(tx.id)}`}>View transaction</Link>
  </div>;
}

export default function LiveTransactionDialog({ onClose, onCreated, alerts = [] }) {
  const { effectiveRole } = useAuthorization();
  const allowed = canRunLiveTransaction(effectiveRole);
  const [form, setForm] = useState(emptyLiveTransaction);
  const [state, setState] = useState('editing');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [errorStatus, setErrorStatus] = useState(null);
  const dialogRef = useRef(null), boundaryRef = useRef(null), inputRef = useRef(null), headingRef = useRef(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const pending = state === 'processing';
  const close = () => { if (!inFlight.current) onClose(); };
  useOverlayFocus({ active: allowed, containerRef: dialogRef, boundaryRef, initialFocusRef: inputRef, onEscape: close });
  useEffect(() => { if (state !== 'editing') headingRef.current?.focus(); }, [state]);
  if (!allowed) return null;
  function reset() { setForm(emptyLiveTransaction()); setState('editing'); setResult(null); setError(''); setErrorStatus(null); }
  async function submit(event) {
    event.preventDefault();
    if (inFlight.current || !allowed) return;
    let payload;
    try { payload = liveTransactionPayload(form); }
    catch (reason) { setError(reason.message); return; }
    inFlight.current = true; setState('processing'); setError(''); setErrorStatus(null);
    try {
      const value = await liveTransactionService.process(payload);
      // Refresh reads after a confirmed success. No result is inserted into collections here.
      onCreated?.();
      if (mounted.current) { setResult(value); setState('success'); }
    } catch (reason) {
      if (mounted.current) { setError(liveTransactionError(reason)); setErrorStatus(reason.status); setState('editing'); }
    } finally { inFlight.current = false; }
  }
  function field(key, title, options = {}) {
    return <label className="dialog-field"><span>{title}{options.required ? '' : ' (optional)'}</span>
      <input ref={key === 'id' ? inputRef : undefined} name={key} value={form[key]} {...options} onChange={(event) => setForm((current) => ({ ...current, [key]: event.target.value }))} />
    </label>;
  }
  return <div className="dialog-backdrop live-backdrop" ref={boundaryRef} onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section className="management-dialog live-transaction-dialog" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="live-transaction-heading" tabIndex={-1}>
      <header><div><span className="page-eyebrow">Live transaction</span><h2 id="live-transaction-heading" tabIndex={-1} ref={headingRef}>{pending ? 'Processing transaction' : result ? 'Transaction processed' : 'Run a live transaction'}</h2></div>
        <button type="button" className="btn btn-secondary" disabled={pending} onClick={close}>Close</button></header>
      {pending ? <div className="live-processing" role="status" aria-live="polite">
        <span className="live-spinner" aria-hidden="true" /><strong>Waiting for the processing result…</strong>
        <p>The server validates, stores and evaluates this transaction. Anomaly analysis runs when eligible.</p>
        <ol aria-label="Processing pipeline overview"><li>Receive transaction</li><li>Check accounting controls</li><li>Analyze anomalies when eligible</li><li>Calculate available combined risk</li><li>Finalize result</li></ol>
        <p>This is the processing sequence; individual stage progress is unavailable.</p>
      </div> : result ? <><LiveTransactionResult {...result} alertLatencyMs={alerts.find((alert) => alert.transactionId === result.transaction.id)?.latencyMs} /><div className="live-actions"><button type="button" className="btn btn-primary" onClick={reset}>Run another transaction</button></div></>
        : <form onSubmit={submit}>
          <p>This creates a real transaction in the application. Only enter records you intend to save.</p>
          {error && <div role="alert" className="live-error"><p>{error}</p>
            {errorStatus === 409 && <button className="btn btn-secondary" type="button" onClick={() => { setForm((current) => ({ ...current, id: newLiveTransactionId() })); setError(''); setErrorStatus(null); }}>Generate new ID</button>}
            {errorStatus === 401 && <Link to="/login">Sign in again</Link>}
            {![400, 401, 403, 409, 422].includes(errorStatus) && <Link to={`/transactions/${encodeURIComponent(form.id)}`}>Check transaction ID</Link>}
          </div>}
          <label className="dialog-field"><span>Load example</span><select defaultValue="" onChange={(event) => {
            const example = LIVE_EXAMPLES[event.target.value];
            if (example) { setForm((current) => ({ ...emptyLiveTransaction(), id: current.id, ...example.fields })); setError(''); }
          }}><option value="">Choose input values</option>{Object.entries(LIVE_EXAMPLES).map(([key, example]) => <option key={key} value={key}>{example.label}</option>)}</select></label>
          <p>Examples populate inputs only. Results depend on the server evaluation and available context.</p>
          <div className="live-form-grid">
            {field('id', 'Transaction ID', { required: true, maxLength: 50 })}
            {field('vendor_name', 'Vendor', { maxLength: 150 })}
            {field('amount', 'Amount', { type: 'number', min: '0', step: 'any', inputMode: 'decimal' })}
            {field('currency', 'Currency', { required: true, pattern: '[A-Za-z]{3}', maxLength: 3 })}
            {field('category', 'Category', { maxLength: 100 })}
            {field('invoice_number', 'Invoice number', { maxLength: 50 })}
          </div>
          <details><summary tabIndex={0}>Advanced / optional fields</summary><div className="live-form-grid">
            {field('vendor_id', 'Vendor ID', { maxLength: 50 })}
            {field('created_by', 'Created by', { maxLength: 50 })}
            {field('approved_by', 'Approved by', { maxLength: 50 })}
            {field('approver_role', 'Approver role', { maxLength: 100 })}
            {field('approval_limit', 'Approval limit', { type: 'number', min: '0', step: 'any', inputMode: 'decimal' })}
            {field('timestamp', 'Timestamp (your local time)', { type: 'datetime-local', step: '1' })}
          </div></details>
          <div className="live-actions"><button type="button" className="btn btn-secondary" onClick={reset}>Reset form</button><button type="submit" className="btn btn-primary">Process transaction</button></div>
        </form>}
    </section>
  </div>;
}
