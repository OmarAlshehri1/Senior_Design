import { apiClient } from '../services/apiClient.js';
import { latestImportPeriod } from './uploadedModels.js';

// The newest record decides the latest import day (list pages are ordered by
// arrival, newest first). Returns null period when the file has no records.
export async function fetchLatestImport(sourceId, signal) {
  const newest = await apiClient.get('/feed-review/transactions', { query: { source_id: sourceId, page: 1, page_size: 1 }, signal });
  return { period: latestImportPeriod(newest?.items?.[0]?.received_at), fileTotal: Number.isSafeInteger(newest?.total) ? newest.total : null };
}

// Display date (YYYY-MM-DD, Riyadh) of a latest-import period.
export const importDay = (period) => new Date(Date.parse(period.period_start) + 3 * 3600000).toISOString().slice(0, 10);
