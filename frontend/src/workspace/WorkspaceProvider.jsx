import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import useAuthorization from '../auth/useAuthorization.js';
import { identityScopeKey } from '../auth/identityScope.js';
import { apiClient } from '../services/apiClient.js';
import {
  CONNECTED_WORKSPACE, isUploaded, readStoredWorkspace, resolveWorkspace, uploadedWorkspace, writeStoredWorkspace,
} from './workspace.js';

const WorkspaceContext = createContext(null);
const DEFAULT_CONTEXT = Object.freeze({
  workspace: CONNECTED_WORKSPACE, sources: [], sourcesStatus: 'idle', feedEnabled: false, uploaded: false, source: null,
  selectConnected: () => {}, selectUploaded: () => {}, reloadSources: () => {},
});

const browserStorage = () => { try { return globalThis.sessionStorage ?? null; } catch { return null; } };

// Keyed by identity so a different user or role never inherits a workspace.
export default function WorkspaceProvider({ children, client = apiClient, storage = browserStorage() }) {
  const authorization = useAuthorization();
  return <WorkspaceState key={identityScopeKey(authorization)} authorization={authorization} client={client} storage={storage}>{children}</WorkspaceState>;
}

function WorkspaceState({ children, authorization, client, storage }) {
  const subjectId = authorization.user?.id ?? (authorization.effectiveRole ? `preview:${authorization.effectiveRole}` : null);
  const [chosen, setChosen] = useState(() => readStoredWorkspace(storage, subjectId));
  const [sources, setSources] = useState([]);
  const [sourcesStatus, setSourcesStatus] = useState('loading');
  const [feedEnabled, setFeedEnabled] = useState(false);
  const [revision, setRevision] = useState(0);
  const sourcesRef = useRef([]);
  sourcesRef.current = sources;

  useEffect(() => {
    let active = true;
    setSourcesStatus((status) => (status === 'success' ? 'refreshing' : 'loading'));
    // One capability request for the whole shell; the Sidebar reads it here.
    client.get('/feed-review/capabilities')
      .then((capability) => {
        if (active) setFeedEnabled(capability?.enabled === true);
        return capability?.enabled === true ? client.get('/feed-review/sources') : { items: [] };
      })
      .then((response) => {
        if (!active) return;
        setSources(Array.isArray(response?.items) ? response.items.filter((item) => typeof item?.id === 'string' && item.id) : []);
        setSourcesStatus('success');
      })
      .catch(() => { if (active) { setSources([]); setFeedEnabled(false); setSourcesStatus('error'); } });
    return () => { active = false; };
  }, [client, revision]);

  const workspace = resolveWorkspace(chosen, sources, sourcesStatus === 'refreshing' ? 'loading' : sourcesStatus);
  const selectConnected = useCallback(() => { setChosen(CONNECTED_WORKSPACE); writeStoredWorkspace(storage, subjectId, CONNECTED_WORKSPACE); }, [storage, subjectId]);
  const selectUploaded = useCallback((sourceId) => {
    const next = uploadedWorkspace(sourceId);
    // A just-imported file may not be in the loaded list yet: re-read the
    // authorized sources before deciding. Until then the choice is kept; if the
    // backend does not list it, the app falls back to connected data.
    if (!sourcesRef.current.some((item) => item.id === sourceId)) { setSourcesStatus('refreshing'); setRevision((value) => value + 1); }
    setChosen(next); writeStoredWorkspace(storage, subjectId, next);
  }, [storage, subjectId]);
  const reloadSources = useCallback(() => setRevision((value) => value + 1), []);

  // A stored source that is no longer authorized silently returns to connected data.
  useEffect(() => {
    if (sourcesStatus === 'success' && isUploaded(chosen) && !isUploaded(workspace)) selectConnected();
  }, [chosen, workspace, sourcesStatus, selectConnected]);

  const value = useMemo(() => ({
    workspace, sources, sourcesStatus, feedEnabled, uploaded: isUploaded(workspace),
    source: isUploaded(workspace) ? sources.find((item) => item.id === workspace.sourceId) ?? { id: workspace.sourceId } : null,
    selectConnected, selectUploaded, reloadSources,
  }), [workspace, sources, sourcesStatus, feedEnabled, selectConnected, selectUploaded, reloadSources]);
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace() {
  return useContext(WorkspaceContext) ?? DEFAULT_CONTEXT;
}

// Renders the uploaded-data page for the selected source, otherwise the
// existing connected page. Connected pages are untouched.
export function WorkspaceRoute({ connected, uploaded }) {
  const { uploaded: isUploadedWorkspace, workspace } = useWorkspace();
  return isUploadedWorkspace && uploaded ? uploaded(workspace.sourceId) : connected;
}
