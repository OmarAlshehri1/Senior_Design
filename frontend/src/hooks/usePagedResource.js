import { useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import AppContext from '../context/contextStore.js';
import { createPagedResource } from '../utils/pagedResource.js';

// `backgroundRefresh` keeps loaded rows visible when an application refresh
// reloads the same query; the first load is unchanged.
export default function usePagedResource(loader, initialQuery, { backgroundRefresh = false } = {}) {
  const dataRevision = useContext(AppContext)?.dataRevision ?? 0;
  const [resource] = useState(() => createPagedResource(loader, initialQuery));
  const snapshot = useSyncExternalStore(resource.subscribe, resource.getSnapshot, resource.getSnapshot);
  const loadedOnce = useRef(false);
  useEffect(() => {
    resource.load(undefined, { background: backgroundRefresh && loadedOnce.current });
    loadedOnce.current = true;
    return resource.cancel;
  }, [resource, dataRevision, backgroundRefresh]);
  return { ...snapshot, resource };
}
