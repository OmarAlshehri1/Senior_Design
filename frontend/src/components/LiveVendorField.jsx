import { useEffect, useState } from 'react';
import { vendorsService } from '../services/vendorsService.js';
import { loadLiveVendorHistory } from '../services/liveVendorHistory.js';
import { vendorHistory } from '../services/vendorHistory.js';

export function LiveVendorField({ form, setForm, inputRef }) {
  const [search, setSearch] = useState('');
  const [items, setItems] = useState([]);
  const [status, setStatus] = useState('loading');
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setStatus('loading');
      vendorsService.listVendors({ query: { search: search.trim() || undefined, page_size: 100 }, signal: controller.signal })
        .then(result => { if (!controller.signal.aborted) { setItems(result.items); setStatus(result.total > result.items.length ? 'more' : 'ready'); } })
        .catch(() => { if (!controller.signal.aborted) { setItems([]); setStatus('error'); } });
    }, search ? 200 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [search]);
  // Presets remain selectable even when intentionally absent from the registry.
  const selected = items.find(item => item.name === form.vendor_name && (item.vendorId ?? '') === form.vendor_id);
  return <div className="dialog-field"><label htmlFor="live-vendor-search">Vendor</label>
    <input ref={inputRef} id="live-vendor-search" name="vendor_search" type="search" placeholder="Search connected vendors" value={search} maxLength={100} onChange={event => setSearch(event.target.value)} />
    <select aria-label="Select vendor" value={selected?.id ?? ''} onChange={event => {
      const vendor = items.find(item => String(item.id) === event.target.value);
      if (vendor) setForm(current => ({ ...current, vendor_name: vendor.name, vendor_id: vendor.vendorId ?? '' }));
    }}>
      <option value="">{form.vendor_name || 'Select a vendor'}</option>
      {items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
    {status === 'loading' && <small role="status">Loading vendors…</small>}
    {status === 'error' && <small role="status">Vendor list unavailable. Try searching again.</small>}
    {status === 'more' && <small>Search to narrow the vendor list.</small>}
    {status === 'ready' && !items.length && <small>No connected vendors match.</small>}
  </div>;
}
export function LiveVendorHistory({ vendorId, vendorName, currency }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    setResult(null);
    if (!vendorId && !vendorName) return;
    const controller = new AbortController();
    loadLiveVendorHistory({ vendorId, vendorName, signal: controller.signal }).then(history => {
      if (!controller.signal.aborted) setResult({ vendorId, vendorName, history });
    }).catch(() => { if (!controller.signal.aborted) setResult({ vendorId, vendorName, error: true }); });
    return () => controller.abort();
  }, [vendorId, vendorName]);
  if (!vendorId && !vendorName) return null;
  if (!result || result.vendorId !== vendorId || result.vendorName !== vendorName) return <div className="live-vendor-history" role="status">Loading vendor history…</div>;
  const history = vendorHistory(result.history, currency);
  if (result.error || !history) return <div className="live-vendor-history">No historical amounts available for this supplier in {currency}.</div>;
  const money = value => new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 2 }).format(value);
  return <dl className="live-vendor-history" title="Calculated from connected transactions in this currency. AI scoring uses the approved model baseline.">
    <div><dt>Historical average</dt><dd>{money(history.average)}</dd></div>
    <div><dt>Typical range · 10th–90th percentile</dt><dd>{money(history.normalMin)}–{money(history.normalMax)}</dd></div>
    <div><dt>Previous transactions · {currency}</dt><dd>{history.count.toLocaleString('en-US')}</dd></div>
  </dl>;
}
