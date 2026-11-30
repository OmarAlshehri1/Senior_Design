import { useEffect, useId, useState } from 'react';
import { AUDIT_SCOPE_TYPES, auditScopeError, auditScopeService, groupAssignments, targetDetail } from '../management/auditScopeService.js';
import { LoadingState } from './RequestStateView.jsx';
import { SearchIcon, XIcon } from './icons.jsx';
import './auditScope.css';

const SEARCH_DELAY_MS = 250;

// Assigned audit scope for one Auditor. Visibility for the Auditor is the
// server-side union of these grants plus assigned alerts and trusted cases.
export default function AuditScopePanel({ auditorId, auditorName, service = auditScopeService }) {
  const headingId = useId();
  const [state, setState] = useState({ status: 'loading', value: null, error: '' });
  const [revision, setRevision] = useState(0);
  const [type, setType] = useState('VENDOR');
  const [term, setTerm] = useState('');
  const [results, setResults] = useState({ status: 'idle', items: [], truncated: false });
  const [busy, setBusy] = useState(null);
  const [pendingRevoke, setPendingRevoke] = useState(null);
  const [message, setMessage] = useState(null);

  useEffect(() => {
    if (!auditorId) return undefined;
    const controller = new AbortController();
    setState((current) => ({ ...current, status: current.value ? 'refreshing' : 'loading', error: '' }));
    service.list(auditorId, { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setState({ status: 'success', value, error: '' }); })
      .catch((error) => { if (!controller.signal.aborted) setState({ status: 'error', value: null, error: auditScopeError(error) }); });
    return () => controller.abort();
  }, [auditorId, revision, service]);

  const canManage = state.value?.can_manage === true;
  useEffect(() => {
    if (!canManage) return undefined;
    const controller = new AbortController();
    setResults((current) => ({ ...current, status: 'loading' }));
    const timer = setTimeout(() => {
      service.search(type, term, { signal: controller.signal })
        .then((value) => { if (!controller.signal.aborted) setResults({ status: 'success', items: Array.isArray(value?.items) ? value.items : [], truncated: value?.truncated === true }); })
        .catch((error) => { if (!controller.signal.aborted) setResults({ status: 'error', items: [], truncated: false, error: auditScopeError(error) }); });
    }, term ? SEARCH_DELAY_MS : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [canManage, type, term, service]);

  const groups = groupAssignments(state.value?.items);
  const assigned = new Set((state.value?.items ?? []).map((item) => `${item.scope_type}:${item.target?.id}`));
  const name = auditorName || state.value?.auditor?.name || 'this auditor';
  const total = state.value?.items?.length ?? 0;
  const typeInfo = AUDIT_SCOPE_TYPES.find((item) => item.key === type);

  async function run(key, action, success) {
    setBusy(key); setMessage(null);
    try { await action(); setMessage({ tone: 'success', text: success }); setRevision((value) => value + 1); }
    catch (error) { setMessage({ tone: 'error', text: auditScopeError(error) }); }
    finally { setBusy(null); setPendingRevoke(null); }
  }

  return <section className="audit-scope panel" aria-labelledby={headingId} aria-busy={state.status === 'loading' || state.status === 'refreshing' || undefined}>
    <header className="audit-scope-header">
      <div>
        <p className="page-eyebrow">Assigned audit scope</p>
        <h2 id={headingId}>{canManage ? `What ${name} can audit` : 'Your assigned audit scope'}</h2>
        <p className="muted">Transactions from every assignment below are combined with assigned alerts and cases. Access is checked by the server on each request; revoking removes it immediately unless another assignment still covers the transaction.</p>
      </div>
      {state.status === 'success' && <span className="audit-scope-count"><strong>{total}</strong> active {total === 1 ? 'assignment' : 'assignments'}</span>}
    </header>
    {state.status === 'loading' && <LoadingState compact message="Loading assigned scope…" />}
    {state.status === 'error' && <div role="alert" className="inline-alert"><p>{state.error}</p><button type="button" className="btn btn-secondary btn-sm" onClick={() => setRevision((value) => value + 1)}>Retry</button></div>}
    {message && <p role={message.tone === 'error' ? 'alert' : 'status'} className={message.tone === 'error' ? 'inline-alert' : 'inline-status'}>{message.text}</p>}
    {state.value && <div className="audit-scope-groups">
      {AUDIT_SCOPE_TYPES.map((scope) => <section key={scope.key} className="audit-scope-group" aria-label={scope.label}>
        <h3>{scope.label}<span>{groups[scope.key].length}</span></h3>
        {groups[scope.key].length === 0 ? <p className="muted audit-scope-empty">None assigned</p>
          : <ul className="audit-scope-chips">{groups[scope.key].map((item) => {
            const label = item.target?.label ?? 'Unavailable target';
            const confirming = pendingRevoke === item.id;
            return <li key={item.id} className={`audit-scope-chip${confirming ? ' is-confirming' : ''}`}>
              <span className="audit-scope-chip-copy"><strong title={label}>{label}</strong><small>{targetDetail(scope.key, item.target) || `Assigned by ${item.assigned_by_name ?? 'a manager'}`}</small></span>
              {canManage && !confirming && <button type="button" className="audit-scope-chip-remove" aria-label={`Revoke ${scope.singular.toLowerCase()} ${label}`} disabled={Boolean(busy)} onClick={() => setPendingRevoke(item.id)}><XIcon width={14} height={14} aria-hidden="true" /></button>}
              {canManage && confirming && <span className="audit-scope-confirm">
                <button type="button" className="btn btn-danger btn-sm" disabled={Boolean(busy)} onClick={() => run(item.id, () => service.revoke(item.id), `${label} revoked.`)}>{busy === item.id ? 'Revoking…' : 'Revoke'}</button>
                <button type="button" className="btn btn-ghost btn-sm" disabled={Boolean(busy)} onClick={() => setPendingRevoke(null)}>Keep</button>
              </span>}
            </li>;
          })}</ul>}
      </section>)}
    </div>}
    {canManage && <div className="audit-scope-add">
      <h3>Add assignment</h3>
      <div className="audit-scope-types" role="radiogroup" aria-label="Assignment type">
        {AUDIT_SCOPE_TYPES.map((scope) => <label key={scope.key} className={`audit-scope-type${type === scope.key ? ' is-selected' : ''}`}>
          <input type="radio" name={`${headingId}-type`} value={scope.key} checked={type === scope.key} onChange={() => { setType(scope.key); setTerm(''); }} />
          <span>{scope.singular}</span>
        </label>)}
      </div>
      <label className="field audit-scope-search"><span className="field-label">Find a {typeInfo.singular.toLowerCase()}</span>
        <span className="audit-scope-search-input"><SearchIcon width={16} height={16} aria-hidden="true" />
          <input type="search" value={term} maxLength={100} placeholder={typeInfo.placeholder} onChange={(event) => setTerm(event.target.value)} /></span>
      </label>
      <div className="audit-scope-results" aria-live="polite" aria-busy={results.status === 'loading' || undefined}>
        {results.status === 'error' && <p role="alert" className="inline-alert">{results.error}</p>}
        {results.status === 'success' && results.items.length === 0 && <p className="muted">No matching {typeInfo.label.toLowerCase()} in the connected data.</p>}
        {results.items.length > 0 && <ul className="audit-scope-result-list">{results.items.map((item) => {
          const key = `${type}:${item.target}`;
          const already = assigned.has(key);
          return <li key={key}>
            <span className="audit-scope-chip-copy"><strong>{item.label}</strong><small>{targetDetail(type, item)}</small></span>
            <button type="button" className="btn btn-secondary btn-sm" disabled={already || Boolean(busy)}
              aria-label={already ? `${item.label} already assigned` : `Assign ${typeInfo.singular.toLowerCase()} ${item.label} to ${name}`}
              onClick={() => run(key, () => service.assign(auditorId, type, item.target), `${item.label} assigned to ${name}.`)}>
              {already ? 'Assigned' : busy === key ? 'Assigning…' : 'Assign'}</button>
          </li>;
        })}</ul>}
        {results.truncated && <p className="muted audit-scope-truncated">Showing the first {results.items.length} matches. Refine the search to find others.</p>}
      </div>
    </div>}
  </section>;
}
