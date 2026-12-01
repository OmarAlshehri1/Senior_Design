// Audit data workspace: which population the main pages present.
// This is presentation context only, never authorization: every request is
// still authorized by the backend for the signed-in user.
export const WORKSPACE_KINDS = Object.freeze({ CONNECTED: 'connected', UPLOADED: 'uploaded' });
export const CONNECTED_WORKSPACE = Object.freeze({ kind: WORKSPACE_KINDS.CONNECTED, sourceId: null });

// Pages with an uploaded-data equivalent. Others always show connected data.
export const UPLOADED_PAGES = Object.freeze({
  '/': 'Dashboard',
  '/dashboard': 'Dashboard',
  '/transactions': 'Transactions',
  '/alerts': 'Needs Review',
  '/reports': 'Reports',
});

const STORAGE_PREFIX = 'audit-workspace:';
const SOURCE_PATTERN = /^[\w.:-]{1,128}$/;

export function uploadedWorkspace(sourceId) {
  return Object.freeze({ kind: WORKSPACE_KINDS.UPLOADED, sourceId });
}

export function isUploaded(workspace) {
  return workspace?.kind === WORKSPACE_KINDS.UPLOADED && typeof workspace.sourceId === 'string' && workspace.sourceId !== '';
}

export function readStoredWorkspace(storage, subjectId) {
  if (!storage || !subjectId) return CONNECTED_WORKSPACE;
  try {
    const value = JSON.parse(storage.getItem(STORAGE_PREFIX + subjectId) ?? 'null');
    return value?.kind === WORKSPACE_KINDS.UPLOADED && SOURCE_PATTERN.test(value.sourceId ?? '') ? uploadedWorkspace(value.sourceId) : CONNECTED_WORKSPACE;
  } catch { return CONNECTED_WORKSPACE; }
}

export function writeStoredWorkspace(storage, subjectId, workspace) {
  if (!storage || !subjectId) return;
  try {
    if (isUploaded(workspace)) storage.setItem(STORAGE_PREFIX + subjectId, JSON.stringify({ kind: workspace.kind, sourceId: workspace.sourceId }));
    else storage.removeItem(STORAGE_PREFIX + subjectId);
  } catch { /* Storage is a convenience; the in-memory choice still applies. */ }
}

// An uploaded workspace is valid only while the backend still lists its source
// for this user. Otherwise the experience falls back to connected data.
export function resolveWorkspace(workspace, sources, sourcesStatus) {
  if (!isUploaded(workspace)) return CONNECTED_WORKSPACE;
  if (sourcesStatus !== 'success') return workspace;
  return sources.some((source) => source.id === workspace.sourceId) ? workspace : CONNECTED_WORKSPACE;
}

export function uploadedPageFor(pathname) {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return Object.hasOwn(UPLOADED_PAGES, path) ? UPLOADED_PAGES[path] : null;
}

// Uploaded exceptions are presented through the same review experience as
// alerts, but keep their own name: they are not application alerts.
export function navigationLabel(link, workspace) {
  return isUploaded(workspace) && link.to === '/alerts' ? 'Needs Review' : link.label;
}

export function sourceLabel(source) {
  if (!source) return 'Uploaded data';
  return `${source.label || source.filename || source.name || source.id}${source.active === false ? ' (inactive)' : ''}`;
}

// Short label for the compact source indicator and Settings.
export function activeSourceLabel(workspace, source) {
  return isUploaded(workspace) ? sourceLabel(source ?? { id: workspace.sourceId }) : 'Connected system';
}
