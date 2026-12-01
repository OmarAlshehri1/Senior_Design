import { useCallback, useEffect, useReducer, useRef } from 'react';
import { onAuthSessionChange, readAuthSession } from '../auth/authSession.js';

export const INITIAL_RESOURCE = Object.freeze({ status: 'loading', data: null, dataKey: null, error: null, errorStatus: null, refreshing: false, refreshError: null });

// Pure transitions. A response is applied only when it belongs to the latest
// request; data for the same key stays visible while it is refreshed.
export function resourceReducer(state, action) {
  switch (action.type) {
    case 'disable': return { ...INITIAL_RESOURCE, status: 'idle' };
    case 'start': return state.data !== null
      ? { ...state, refreshing: true, refreshError: null }
      : { ...state, status: 'loading', error: null, refreshing: false, refreshError: null };
    case 'success': return { status: 'success', data: action.data, dataKey: action.key, error: null, errorStatus: null, refreshing: false, refreshError: null };
    case 'failure': return state.data !== null && state.dataKey === action.key
      ? { ...state, refreshing: false, refreshError: action.error, errorStatus: action.status ?? null }
      : { status: 'error', data: null, dataKey: null, error: action.error, errorStatus: action.status ?? null, refreshing: false, refreshError: null };
    default: return state;
  }
}

const message = (error, fallback) => (error instanceof Error && error.message ? error.message : fallback);

// Last authoritative response per signed-in user, so returning to a page paints
// immediately and then revalidates. Never shared across identities: entries are
// keyed by user id and the whole cache is dropped on any session change.
const lastData = new Map();
const MAX_ENTRIES = 50;
let cacheListener = false;
function cacheSlot(cacheKey, requestKey) {
  if (!cacheKey) return null;
  let userId = null;
  try { userId = readAuthSession()?.user?.id ?? null; } catch { userId = null; }
  if (!userId) return null;
  if (!cacheListener) { cacheListener = true; onAuthSessionChange(() => lastData.clear()); }
  return `${userId}\u0000${cacheKey}\u0000${typeof requestKey === 'string' ? requestKey : JSON.stringify(requestKey)}`;
}
export function clearResourceCache() { lastData.clear(); }

function initialState(enabled, slot, requestKey) {
  if (!enabled) return { ...INITIAL_RESOURCE, status: 'idle' };
  if (slot && lastData.has(slot)) return { ...INITIAL_RESOURCE, status: 'success', data: lastData.get(slot), dataKey: requestKey };
  return INITIAL_RESOURCE;
}

export default function useAuthoritativeResource(loader, { requestKey = 'default', refreshKey = 0, enabled = true, errorMessage = 'This section is unavailable.', cacheKey = null } = {}) {
  const [state, dispatch] = useReducer(resourceReducer, undefined, () => initialState(enabled, cacheSlot(cacheKey, requestKey), requestKey));
  const sequence = useRef(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const [retryToken, retry] = useReducer((value) => value + 1, 0);

  useEffect(() => {
    const id = ++sequence.current;
    if (!enabled) { dispatch({ type: 'disable' }); return undefined; }
    const controller = new AbortController();
    dispatch({ type: 'start' });
    Promise.resolve().then(() => loaderRef.current({ signal: controller.signal })).then(
      (data) => {
        if (id !== sequence.current) return;
        const slot = cacheSlot(cacheKey, requestKey);
        if (slot) { lastData.delete(slot); lastData.set(slot, data); if (lastData.size > MAX_ENTRIES) lastData.delete(lastData.keys().next().value); }
        dispatch({ type: 'success', data, key: requestKey });
      },
      (error) => { if (id === sequence.current && !controller.signal.aborted) dispatch({ type: 'failure', error: message(error, errorMessage), status: error?.status ?? null, key: requestKey }); },
    );
    return () => controller.abort();
  }, [requestKey, refreshKey, retryToken, enabled, errorMessage, cacheKey]);

  const reload = useCallback(() => retry(), []);
  return { ...state, stale: state.data !== null && state.dataKey !== requestKey, retry: reload };
}
