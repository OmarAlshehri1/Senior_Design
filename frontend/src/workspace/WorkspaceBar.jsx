import { useId } from 'react';
import { useLocation } from 'react-router-dom';
import { useWorkspace } from './WorkspaceProvider.jsx';
import { sourceLabel, uploadedPageFor } from './workspace.js';
import { ChevronDownIcon, FolderIcon } from '../components/icons.jsx';
import './workspace.css';

const CONNECTED_VALUE = '__connected__';

// Audit data selector. Switching changes only which population the pages
// present; it never deletes, copies or re-authorizes anything.
export default function WorkspaceBar() {
  const id = useId();
  const { pathname } = useLocation();
  const { workspace, sources, sourcesStatus, uploaded, source, selectConnected, selectUploaded } = useWorkspace();
  if (!uploaded && (sourcesStatus === 'loading' || sources.length === 0)) return null;
  const page = uploadedPageFor(pathname);
  const value = uploaded ? workspace.sourceId : CONNECTED_VALUE;

  return <section className={`workspace-bar${uploaded ? ' is-uploaded' : ''}`} aria-label="Audit data">
    <div className="workspace-select">
      <label htmlFor={id}><FolderIcon width={15} height={15} aria-hidden="true" />Audit data</label>
      <span className="workspace-select-control">
        <select id={id} value={value} onChange={(event) => (event.target.value === CONNECTED_VALUE ? selectConnected() : selectUploaded(event.target.value))}>
          <option value={CONNECTED_VALUE}>Connected Data</option>
          {sources.map((item) => <option key={item.id} value={item.id}>Uploaded: {sourceLabel(item)}</option>)}
          {uploaded && !sources.some((item) => item.id === workspace.sourceId) && <option value={workspace.sourceId}>Uploaded: {workspace.sourceId}</option>}
        </select>
        <ChevronDownIcon width={14} height={14} aria-hidden="true" />
      </span>
    </div>
    <details className="workspace-help"><summary>Workspace details</summary><p className="workspace-context">
      {!uploaded ? <span>Application transactions, alerts and cases.</span>
        : page ? <span><strong>{page}</strong> · uploaded records from <strong>{sourceLabel(source)}</strong></span>
          : <span>This page uses connected data. Uploaded data covers Dashboard, Transactions, Exceptions and Reports.</span>}
    </p></details>
    {uploaded && <button type="button" className="btn btn-primary btn-sm workspace-return" onClick={selectConnected}>Return to Connected Data</button>}
  </section>;
}
