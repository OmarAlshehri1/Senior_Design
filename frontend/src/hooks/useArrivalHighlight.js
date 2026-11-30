import { useEffect, useRef, useState } from 'react';
import { arrivedIds } from '../utils/arrivals.js';

const EMPTY = Object.freeze(new Set());

// Marks IDs that appear in a later settled authoritative snapshot of the same
// view. The first snapshot, and any change of view (page, filters, sort),
// only establish the baseline.
export default function useArrivalHighlight(ids, { ready, scopeKey = '', duration = 4000 } = {}) {
  const previous = useRef(null);
  const timer = useRef(null);
  const [arrived, setArrived] = useState(EMPTY);
  const signature = ids.join('\u0000');

  useEffect(() => {
    if (!ready) return;
    const result = arrivedIds(previous.current, { scopeKey, ids });
    previous.current = result.snapshot;
    if (!result.arrived.length) return;
    clearTimeout(timer.current);
    setArrived(new Set(result.arrived));
    timer.current = setTimeout(() => setArrived(EMPTY), duration);
  }, [ready, scopeKey, signature, duration]); // `signature` stands for `ids`.

  useEffect(() => () => clearTimeout(timer.current), []);
  return arrived;
}
