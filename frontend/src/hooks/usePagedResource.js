import { useContext, useEffect, useState, useSyncExternalStore } from 'react';
import AppContext from '../context/contextStore.js';
import { createPagedResource } from '../utils/pagedResource.js';

export default function usePagedResource(loader, initialQuery) {
  const dataRevision = useContext(AppContext)?.dataRevision ?? 0;
  const [resource] = useState(() => createPagedResource(loader, initialQuery));
  const snapshot = useSyncExternalStore(resource.subscribe, resource.getSnapshot, resource.getSnapshot);
  useEffect(() => {
    resource.load();
    return resource.cancel;
  }, [resource, dataRevision]);
  return { ...snapshot, resource };
}
