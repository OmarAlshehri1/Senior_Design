// Pure comparison used by row-arrival highlighting. Only additions to the same
// view count; the first snapshot of a view never reports arrivals.
export function arrivedIds(previous, { scopeKey = '', ids = [] } = {}) {
  const list = ids.filter((id) => id != null);
  const snapshot = { scopeKey, ids: new Set(list) };
  if (!previous || previous.scopeKey !== scopeKey) return { snapshot, arrived: [] };
  return { snapshot, arrived: list.filter((id) => !previous.ids.has(id)) };
}
