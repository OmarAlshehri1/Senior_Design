import { useCallback, useEffect, useReducer, useRef } from 'react';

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

export default function useAuthoritativeResource(loader, { requestKey = 'default', refreshKey = 0, enabled = true, errorMessage = 'This section is unavailable.' } = {}) {
  const [state, dispatch] = useReducer(resourceReducer, enabled ? INITIAL_RESOURCE : { ...INITIAL_RESOURCE, status: 'idle' });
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
      (data) => { if (id === sequence.current) dispatch({ type: 'success', data, key: requestKey }); },
      (error) => { if (id === sequence.current && !controller.signal.aborted) dispatch({ type: 'failure', error: message(error, errorMessage), status: error?.status ?? null, key: requestKey }); },
    );
    return () => controller.abort();
  }, [requestKey, refreshKey, retryToken, enabled, errorMessage]);

  const reload = useCallback(() => retry(), []);
  return { ...state, stale: state.data !== null && state.dataKey !== requestKey, retry: reload };
}
