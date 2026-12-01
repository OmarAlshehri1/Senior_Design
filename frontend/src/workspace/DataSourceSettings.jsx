import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import useAuthorization from '../auth/useAuthorization.js';
import { APPLICATION_ROUTES } from '../auth/routeAccess.js';
import { Badge } from '../components/ui/Layout.jsx';
import { DocIcon, FolderIcon, ShieldIcon } from '../components/icons.jsx';
import { useWorkspace } from './WorkspaceProvider.jsx';
import { sourceLabel } from './workspace.js';
import './workspace.css';

// Settings → Data Source. Choosing a source changes only which population the
// Dashboard, Transactions, Needs Review and Reports present. Every request is
// still authorized by the backend; nothing is copied, merged or deleted.
export default function DataSourceSettings() {
  const selectId = useId();
  const { effectiveRole } = useAuthorization();
  const { workspace, sources, sourcesStatus, feedEnabled, uploaded, selectConnected, selectUploaded } = useWorkspace();
  const [choice, setChoice] = useState(uploaded ? workspace.sourceId : sources[0]?.id ?? '');
  const [message, setMessage] = useState('');
  useEffect(() => {
    setChoice((current) => (uploaded ? workspace.sourceId : sources.some((item) => item.id === current) ? current : sources[0]?.id ?? ''));
  }, [uploaded, workspace.sourceId, sources]);
  const chosen = sources.find((item) => item.id === choice) ?? null;
  const useConnected = () => { selectConnected(); setMessage('Connected system data is now active across the application.'); };
  const useUploaded = () => {
    if (!choice) return;
    selectUploaded(choice);
    setMessage(`${sourceLabel(chosen ?? { id: choice })} is now active for Dashboard, Transactions, Needs Review and Reports.`);
  };
  const loading = sourcesStatus === 'loading';

  return <section className="settings-group data-source-settings" id="data-source" aria-labelledby="data-source-heading">
    <header className="settings-group-header">
      <h2 id="data-source-heading">Data Source</h2>
      <p>Choose which transactions the application audits. Navigation and pages stay the same.</p>
    </header>
    <div className="data-source-options" role="group" aria-label="Transaction source">
      <article className={`data-source-option${uploaded ? '' : ' is-active'}`}>
        <span className="data-source-icon" aria-hidden="true"><ShieldIcon width={18} height={18} /></span>
        <div className="data-source-copy">
          <h3>Connected System</h3>
          <p>Live payments received through the transaction API.</p>
        </div>
        <div className="data-source-state">{uploaded ? <Badge tone="neutral">Available</Badge> : <Badge tone="low" dot>Active</Badge>}</div>
        <button type="button" className={`btn ${uploaded ? 'btn-primary' : 'btn-secondary'} btn-sm`} disabled={!uploaded} onClick={useConnected}>
          {uploaded ? 'Use connected data' : 'In use'}
        </button>
      </article>
      <article className={`data-source-option${uploaded ? ' is-active' : ''}`}>
        <span className="data-source-icon" aria-hidden="true"><FolderIcon width={18} height={18} /></span>
        <div className="data-source-copy">
          <h3>Uploaded File</h3>
          {loading ? <p>Checking processed files…</p>
            : !feedEnabled || sources.length === 0 ? <p>No processed company files{effectiveRole === 'ADMIN' ? ' yet' : ' are assigned to you'}.</p>
              : sources.length === 1 ? <p className="data-source-file" title={sourceLabel(sources[0])}><DocIcon width={14} height={14} aria-hidden="true" />{sourceLabel(sources[0])}</p>
                : <label className="data-source-select" htmlFor={selectId}><span className="sr-only">Uploaded file</span>
                  <select id={selectId} className="input" value={choice} onChange={(event) => setChoice(event.target.value)}>
                    {sources.map((item) => <option key={item.id} value={item.id}>{sourceLabel(item)}</option>)}
                  </select></label>}
        </div>
        <div className="data-source-state">{uploaded ? <Badge tone="low" dot>Active</Badge> : sources.length ? <Badge tone="neutral">Available</Badge> : null}</div>
        {sources.length > 0
          ? <button type="button" className={`btn ${uploaded && choice === workspace.sourceId ? 'btn-secondary' : 'btn-primary'} btn-sm`}
            disabled={!choice || (uploaded && choice === workspace.sourceId)} onClick={useUploaded}>
            {uploaded && choice === workspace.sourceId ? 'In use' : 'Use uploaded data'}
          </button>
          : effectiveRole === 'ADMIN' && <Link className="btn btn-secondary btn-sm" to={APPLICATION_ROUTES.COMPANY_IMPORTS}>Import transactions</Link>}
      </article>
    </div>
    {message && <p className="data-source-message" role="status">{message}</p>}
  </section>;
}
