import { vendorsService } from './vendorsService.js';
import { transactionsService } from './transactionsService.js';

// Unregistered suppliers can have genuine payment history without a registry bundle.
// Fetch every authorized matching page and retain exact identity matches only.
export async function loadLiveVendorHistory({ vendorId, vendorName, signal }, { vendors = vendorsService, transactions = transactionsService } = {}) {
  let unavailable;
  try {
    return (await vendors.getVendor(vendorId || vendorName, { signal })).transactions ?? [];
  } catch (error) {
    if (![404, 502, 503, 504].includes(error.status) || signal?.aborted) throw error;
    unavailable = error;
  }
  const query = { search: String(vendorName || vendorId).slice(0, 100), page_size: 100, sort_by: 'newest' };
  const first = await transactions.list({ query: { ...query, page: 1 }, signal });
  const rows = [...first.items];
  for (let page = 2; page <= Math.ceil(first.total / 100); page++) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    rows.push(...(await transactions.list({ query: { ...query, page }, signal })).items);
  }
  const normalize = value => String(value ?? '').trim().toLocaleLowerCase('en-US');
  const seen = new Set();
  const matched = rows.filter(tx => {
    if (seen.has(tx.id)) return false;
    seen.add(tx.id);
    return vendorId ? tx.vendorId === vendorId : normalize(tx.vendor) === normalize(vendorName);
  }).map(tx => ({ amount: tx.amount, currency: tx.currency }));
  if (!matched.length && unavailable.status !== 404) throw unavailable;
  return matched;
}
