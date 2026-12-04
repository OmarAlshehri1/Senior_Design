import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import useAuthorization from '../auth/useAuthorization.js';
import useOverlayFocus from '../accessibility/useOverlayFocus.js';
import { Badge } from './ui/Layout.jsx';
import TransactionReference from './TransactionReference.jsx';
import { modelMetadataService } from '../services/modelMetadataService.js';
import {
  canRunLiveTransaction, DEFAULT_LIVE_CURRENCY, emptyLiveTransaction, LIVE_EXAMPLES, LIVE_RULES, livePreflight, liveTransactionPayload,
  liveTransactionError, liveTransactionService, newLiveTransactionId,
} from '../services/liveTransaction.js';
import './liveTransaction.css';
import { LiveVendorField, LiveVendorHistory } from './LiveVendorField.jsx';

const score = (value, missing = 'Unavailable') => value == null ? missing : `${value}/100`;
const label = (value) => value == null ? 'Unavailable' : String(value).replaceAll('_', ' ');

// Compact Rules → AI → Risk summary of the saved server result.
function ResultPipeline({ tx }) {
  const rules = Array.isArray(tx.rule_results) ? tx.rule_results : [];
  const evaluated = rules.filter((rule) => ['PASSED', 'FAILED'].includes(rule.status));
  const failed = evaluated.filter((rule) => rule.status === 'FAILED').length;
  const risk = tx.risk_score == null ? null : tx.risk_level;
  const tone = ['LOW', 'MEDIUM', 'HIGH'].includes(risk) ? risk.toLowerCase() : 'neutral';
  return <ol className="live-pipeline is-done" aria-label="Processing result">
    <li className="is-complete"><span>Processing</span><strong>Saved</strong></li>
    <li className={failed ? 'is-flagged' : 'is-complete'}><span>Rules</span><strong>{evaluated.length ? `${failed} of ${evaluated.length} failed` : 'Not evaluated'}</strong><small>Rule score {score(tx.rule_score)}</small></li>
    <li className={tx.ai_score == null ? 'is-missing' : 'is-complete'}><span>AI</span><strong>{score(tx.ai_score, 'Unavailable')}</strong><small>Pattern score</small></li>
    <li className={`is-risk tone-${tone}`}><span>Risk</span><strong>{risk ? `${risk[0]}${risk.slice(1).toLowerCase()}` : 'Not scored'}</strong><small>{score(tx.risk_score, 'Combined risk unavailable')}</small></li>
  </ol>;
}

export function LiveTransactionResult({ transaction: tx, responseTimeMs, alertLatencyMs }) {
  const latency = tx.latency_ms ?? alertLatencyMs;
  const risk = tx.risk_score == null ? null : tx.risk_level;
  const tone = ['LOW', 'MEDIUM', 'HIGH'].includes(risk) ? risk.toLowerCase() : 'neutral';
  return <div className="live-result">
    <ResultPipeline tx={tx} />
    <div className={`live-risk live-risk-${tone}`}>
      <span>Combined risk</span><strong>{score(tx.risk_score, 'Not scored')}</strong><Badge tone={tone}>{risk || 'Unscored'}</Badge>
    </div>
    <dl className="live-result-facts">
      <div><dt>Reference</dt><dd><TransactionReference value={tx.id} /></dd></div>
      <div><dt>Vendor</dt><dd>{tx.vendor_name ?? 'Unavailable'}</dd></div>
      <div><dt>Amount</dt><dd>{tx.amount ?? 'Unavailable'} {tx.currency}</dd></div>
    </dl>
    <div className="live-timing" aria-label="Timing">
      <p className="live-time"><span>API response time</span><strong>{(responseTimeMs / 1000).toFixed(2)} s</strong><small>Browser-measured request time · from submit to saved result</small></p>
      {latency != null && <p className="live-time is-alert"><span>Alert creation latency</span><strong>{latency} ms</strong><small>Backend-derived · from request receipt to alert</small></p>}
    </div>
    {tx.ai_score == null && <p className="live-note">AI score unavailable{tx.unscored_reason || tx.ai_unavailable_reason ? `: ${tx.unscored_reason || tx.ai_unavailable_reason}` : '.'}</p>}
    {tx.risk_score == null && <p className="live-note">Combined risk is unavailable. Missing analysis is never treated as a zero score.</p>}
    <details className="live-details">
      <summary>Control results and details</summary>
      <ul className="live-rule-list">{Object.entries(LIVE_RULES).map(([key, name]) => {
        const rule = tx.rule_results?.find((item) => item.rule_key === key);
        return <li key={key}><span>{name}</span><Badge tone={rule?.status === 'FAILED' ? 'medium' : rule?.status === 'PASSED' ? 'low' : 'neutral'}>{label(rule?.status)}</Badge>
          <p>{rule?.detail || 'No additional detail was returned.'}{rule?.evidence?.gate_reasons?.length > 0 && <> Evaluation reasons: {rule.evidence.gate_reasons.map(label).join(', ')}</>}</p>
        </li>;
      })}</ul>
      <dl className="live-result-facts">
        <div><dt>Data quality</dt><dd>{label(tx.data_quality_status)}</dd></div>
        <div><dt>Rule status</dt><dd>{label(tx.rule_status)}</dd></div>
        <div><dt>Vendor monitoring</dt><dd>{label(tx.vendor_monitoring_status)}</dd></div>
      </dl>
      {tx.missing_fields?.length > 0 && <p>Missing fields: {tx.missing_fields.map(label).join(', ')}</p>}
      {tx.rule_score != null && tx.ai_score != null && <p>60% Rule Score + 40% AI Score → Combined Risk. The combined score is the saved server result.</p>}
      {tx.explanation && <p>{typeof tx.explanation === 'string' ? tx.explanation : tx.explanation.summary || 'No summary was returned.'}</p>}
    </details>
    <p className="live-note">Saved. Dashboard, Transactions and Alerts refresh automatically; alerts appear only if the server creates one.</p>
    <Link className="btn btn-secondary" to={`/transactions/${encodeURIComponent(tx.id)}`}>View transaction</Link>
  </div>;
}

function Field({ name, title, form, setForm, inputRef, ...options }) {
  return <label className="dialog-field"><span>{title}</span>
    <input ref={inputRef} name={name} value={form[name]} {...options} onChange={(event) => setForm((current) => ({ ...current, [name]: event.target.value }))} />
  </label>;
}

export default function LiveTransactionDialog({ onClose, onCreated, alerts = [] }) {
  const { effectiveRole } = useAuthorization();
  const allowed = canRunLiveTransaction(effectiveRole);
  const [modelCurrency, setModelCurrency] = useState(DEFAULT_LIVE_CURRENCY);
  const [form, setForm] = useState(() => emptyLiveTransaction());
  const [state, setState] = useState('editing');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [errorStatus, setErrorStatus] = useState(null);
  const [attempted, setAttempted] = useState(false);
  const dialogRef = useRef(null), boundaryRef = useRef(null), inputRef = useRef(null), headingRef = useRef(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // The model's scoring currency comes from the authoritative dataset metadata.
  useEffect(() => {
    const controller = new AbortController();
    modelMetadataService.get({ signal: controller.signal }).then((value) => {
      if (controller.signal.aborted || !value?.currency) return;
      setModelCurrency(value.currency);
      setForm((current) => (current.amount || current.vendor_name ? current : { ...current, currency: value.currency }));
    }).catch(() => {});
    return () => controller.abort();
  }, []);
  const pending = state === 'processing';
  const close = () => { if (!inFlight.current) onClose(); };
  useOverlayFocus({ active: allowed, containerRef: dialogRef, boundaryRef, initialFocusRef: inputRef, onEscape: close });
  useEffect(() => { if (state !== 'editing') headingRef.current?.focus(); }, [state]);
  if (!allowed) return null;
  const issues = livePreflight(form, { modelCurrency });
  const ready = issues.length === 0;
  function reset() { setForm(emptyLiveTransaction(modelCurrency)); setState('editing'); setResult(null); setError(''); setErrorStatus(null); setAttempted(false); }
  function applyPreset(example) {
    setForm((current) => ({ ...emptyLiveTransaction(modelCurrency), id: current.id, ...example.fields(), currency: modelCurrency }));
    setError(''); setAttempted(false);
  }
  async function submit(event) {
    event.preventDefault();
    if (inFlight.current || !allowed) return;
    setAttempted(true);
    if (!ready) return;
    let payload;
    try { payload = liveTransactionPayload(form); }
    catch (reason) { setError(reason.message); return; }
    inFlight.current = true; setState('processing'); setError(''); setErrorStatus(null);
    try {
      const value = await liveTransactionService.process(payload);
      // Refresh authoritative reads after a confirmed success. Nothing is inserted locally.
      onCreated?.();
      if (mounted.current) { setResult(value); setState('success'); }
    } catch (reason) {
      if (mounted.current) { setError(liveTransactionError(reason)); setErrorStatus(reason.status); setState('editing'); }
    } finally { inFlight.current = false; }
  }
  const props = { form, setForm };
  return <div className="dialog-backdrop live-backdrop" ref={boundaryRef} onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section className="management-dialog live-transaction-dialog" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="live-transaction-heading" tabIndex={-1}>
      <header><div><span className="page-eyebrow">Live transaction</span><h2 id="live-transaction-heading" tabIndex={-1} ref={headingRef}>{pending ? 'Processing transaction' : result ? 'Transaction processed' : 'Run a live transaction'}</h2></div>
        <button type="button" className="btn btn-secondary" disabled={pending} onClick={close}>Close</button></header>
      {pending ? <div className="live-processing" role="status" aria-live="polite">
        <ol className="live-pipeline is-running" aria-label="Processing pipeline">
          <li><span>Processing</span><strong>Saving</strong></li><li><span>Rules</span><strong>5 controls</strong></li><li><span>AI</span><strong>Pattern score</strong></li><li><span>Risk</span><strong>Combined</strong></li>
        </ol>
        <p><span className="live-spinner" aria-hidden="true" /> Waiting for the server result…</p>
      </div> : result ? <><LiveTransactionResult {...result} alertLatencyMs={alerts.find((alert) => alert.transactionId === result.transaction.id)?.latencyMs} /><div className="live-actions"><button type="button" className="btn btn-primary" onClick={reset}>Run another transaction</button></div></>
        : <form onSubmit={submit} noValidate>
          {error && <div role="alert" className="live-error"><p>{error}</p>
            {errorStatus === 409 && <button className="btn btn-secondary" type="button" onClick={() => { setForm((current) => ({ ...current, id: newLiveTransactionId() })); setError(''); setErrorStatus(null); }}>Generate new ID</button>}
            {errorStatus === 401 && <Link to="/login">Sign in again</Link>}
            {![400, 401, 403, 409, 422].includes(errorStatus) && <Link to={`/transactions/${encodeURIComponent(form.id)}`}>Check transaction ID</Link>}
          </div>}
          <fieldset className="live-examples"><legend>Presets</legend>
            <div className="live-example-list">{Object.entries(LIVE_EXAMPLES).map(([key, example]) => <button key={key} type="button" className="live-example" onClick={() => applyPreset(example)}>
              <strong>{example.label}</strong><small>{example.description}</small></button>)}</div>
          </fieldset>
          <div className="live-form-grid live-primary">
            <LiveVendorField {...props} inputRef={inputRef} />
            <label className="dialog-field"><span>Amount</span><span className="live-amount">
              <input name="amount" value={form.amount} type="number" min="0" step="any" inputMode="decimal" onChange={(event) => setForm((current) => ({ ...current, amount: event.target.value }))} />
              <span className="live-currency" aria-label={`Currency ${form.currency}`}>{form.currency || '—'}</span></span></label>
            <Field {...props} name="category" title="Category" maxLength={100} />
            <Field {...props} name="timestamp" title="Date and time" type="datetime-local" step="1" />
            <LiveVendorHistory vendorId={form.vendor_id} vendorName={form.vendor_name} currency={form.currency} />
          </div>
          <details className="live-advanced"><summary>Advanced details <small>vendor ID, invoice, approval</small></summary>
            <div className="live-form-grid">
              <Field {...props} name="vendor_id" title="Vendor ID" maxLength={50} />
              <Field {...props} name="invoice_number" title="Invoice number" maxLength={50} />
              <Field {...props} name="created_by" title="Created by" maxLength={50} />
              <Field {...props} name="approved_by" title="Approved by" maxLength={50} />
              <Field {...props} name="approver_role" title="Approver role" maxLength={100} />
              <Field {...props} name="approval_limit" title="Approval limit" type="number" min="0" step="any" inputMode="decimal" />
              <Field {...props} name="currency" title="Currency" maxLength={3} />
              <Field {...props} name="id" title="Transaction ID" maxLength={50} />
            </div>
          </details>
          <div className={`live-readiness${ready ? ' is-complete' : ''}`} aria-live="polite">
            {ready ? <p><strong>Ready</strong> · all five controls and the AI score have their inputs</p>
              : <><p><strong>{issues.length === 1 ? '1 item' : `${issues.length} items`} to complete</strong> before processing{attempted ? '' : ' · choose a preset to fill everything'}</p>
                <ul>{issues.map((issue) => <li key={issue}>{issue}</li>)}</ul></>}
          </div>
          <div className="live-actions"><button type="button" className="btn btn-secondary" onClick={reset}>Reset</button><button type="submit" className="btn btn-primary" disabled={!ready} aria-disabled={!ready}>Process transaction</button></div>
        </form>}
    </section>
  </div>;
}
