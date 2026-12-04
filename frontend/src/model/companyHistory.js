// Local descriptive analysis only. No network, storage, model loading or scoring.
export const HISTORY_LIMITS = Object.freeze({ bytes: 10 * 1024 * 1024, expanded: 32 * 1024 * 1024, rows: 50000, columns: 128 });
const decoder = new TextDecoder('utf-8', { fatal: true });
const crcTable = Array.from({length:256},(_,value)=>{let crc=value;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);return crc>>>0;});
const checksum = bytes => {let crc=0xffffffff;for(const byte of bytes)crc=(crc>>>8)^crcTable[(crc^byte)&255];return (crc^0xffffffff)>>>0;};
const checkAbort = (signal) => { if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError'); };
const heading = (value) => String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
const knownCurrencies = new Set(typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('currency') : ['SAR','USD','AED','EUR','GBP','JPY','CAD','AUD','CHF','INR','CNY','KWD','BHD','OMR','QAR']);
const amountHeaderCurrency = value => {const code = value.match(/^(?:amount|transactionamount|purchaseamount|expenseamount)([a-z]{3})$/)?.[1]?.toUpperCase();return knownCurrencies.has(code) ? code : '';};
const aliases = {
  amount: ['amount', 'transactionamount', 'totalamount', 'purchaseamount', 'expenseamount', 'paymentamount', 'total'],
  vendor: ['vendor', 'vendorname', 'supplier', 'suppliername', 'merchant', 'merchantname', 'payeename', 'payee'],
  currency: ['currency', 'currencycode', 'transactioncurrency'],
  category: ['category', 'expensecategory', 'purchasecategory', 'department', 'costcenter', 'glcategory'],
};

export function parseHistoryCsv(text) {
  text = text.replace(/^\uFEFF/, '');
  // Delimiter is chosen from the first logical header, respecting quoted fields.
  const firstLine = text.split(/\r?\n/, 1)[0];
  const scores = [',', ';', '\t'].map(delimiter => ({ delimiter, count: 0 }));
  let quoted = false;
  for (let i = 0; i < firstLine.length; i++) {
    if (firstLine[i] === '"') { if (quoted && firstLine[i + 1] === '"') i++; else quoted = !quoted; }
    else if (!quoted) { const entry = scores.find(item => item.delimiter === firstLine[i]); if (entry) entry.count++; }
  }
  const delimiter = scores.sort((a,b) => b.count - a.count)[0].delimiter;
  const rows = []; let row = [], field = '', inQuotes = false, closed = false;
  const cell = () => { row.push(field); field = ''; closed = false; if (row.length > HISTORY_LIMITS.columns) throw new Error('Use a file with at most 128 columns.'); };
  const line = () => { cell(); if (row.some(value => value.trim())) rows.push(row); row = []; if (rows.length > HISTORY_LIMITS.rows + 1) throw new Error('Use at most 50,000 historical transactions.'); };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else { inQuotes = false; closed = true; } }
      else field += c;
    } else if (c === '"' && !field && !closed) inQuotes = true;
    else if (c === delimiter) cell();
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; line(); }
    else if (closed) { if (!/\s/.test(c)) throw new Error('A quoted CSV value is malformed.'); }
    else if (c === '"') throw new Error('A CSV value contains an unexpected quote.');
    else field += c;
    if (field.length > 20000) throw new Error('A cell is too long. Use a transaction table without embedded documents.');
  }
  if (inQuotes) throw new Error('A quoted CSV value is unfinished.');
  if (row.length || field || closed) line();
  if (!rows.length) throw new Error('This file is empty.');
  const width = rows[0].length;
  if (rows.some(r => r.length > width)) throw new Error('CSV rows have more values than the header. Check the delimiter and quotes.');
  return { rows, sheet: null };
}

async function unzipWorkbook(buffer, signal) {
  const view = new DataView(buffer), bytes = new Uint8Array(buffer);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0 || view.getUint16(end + 4, true) || view.getUint16(end + 6, true)) throw new Error('Use a standard, unencrypted XLSX workbook.');
  const entries = view.getUint16(end + 10, true), offset = view.getUint32(end + 16, true), size = view.getUint32(end + 12, true);
  if (entries > 500 || offset + size > end || entries === 65535) throw new Error('This workbook is too complex. Export its transaction sheet as CSV.');
  const files = new Map(); let cursor = offset, expanded = 0;
  for (let i = 0; i < entries; i++) {
    checkAbort(signal);
    if (cursor + 46 > end || view.getUint32(cursor, true) !== 0x02014b50) throw new Error('The workbook ZIP directory is invalid.');
    const flags = view.getUint16(cursor + 8, true), method = view.getUint16(cursor + 10, true), crc = view.getUint32(cursor + 16, true);
    const compressed = view.getUint32(cursor + 20, true), uncompressed = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true), extra = view.getUint16(cursor + 30, true), comment = view.getUint16(cursor + 32, true);
    const local = view.getUint32(cursor + 42, true);
    if (cursor + 46 + nameLength + extra + comment > offset + size) throw new Error('The workbook ZIP directory is incomplete.');
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    if (flags & 1 || ![0,8].includes(method) || name.startsWith('/') || name.includes('\\') || name.split('/').includes('..') || files.has(name)) throw new Error('Use a standard, unencrypted XLSX workbook.');
    expanded += uncompressed;
    if (expanded > HISTORY_LIMITS.expanded) throw new Error('Expanded workbook exceeds 32 MiB. Export a smaller CSV.');
    if (local + 30 > offset || view.getUint32(local, true) !== 0x04034b50) throw new Error('The workbook ZIP entry is invalid.');
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (start + compressed > offset) throw new Error('The workbook ZIP entry is incomplete.');
    files.set(name, { start, compressed, uncompressed, method, crc });
    cursor += 46 + nameLength + extra + comment;
  }
  let consumed = 0;
  return async (name) => {
    checkAbort(signal);
    const entry = files.get(name);
    if (!entry) throw new Error('The workbook is missing its transaction sheet.');
    let data = bytes.subarray(entry.start, entry.start + entry.compressed);
    if (entry.method === 8) {
      if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot read XLSX. Export the sheet as CSV.');
      let inflater;
      try { inflater = new DecompressionStream('deflate-raw'); } catch { throw new Error('This browser cannot read XLSX compression. Export the sheet as CSV.'); }
      const reader = new Blob([data]).stream().pipeThrough(inflater).getReader();
      const chunks = []; let length = 0;
      try {
        while (true) { checkAbort(signal); const next = await reader.read(); if (next.done) break; length += next.value.length; if (length > entry.uncompressed || consumed + length > HISTORY_LIMITS.expanded) throw new Error('Expanded workbook exceeds its safe size limit.'); chunks.push(next.value); }
      } finally { await reader.cancel().catch(() => {}); }
      data = new Uint8Array(length); let at = 0; for (const chunk of chunks) { data.set(chunk, at); at += chunk.length; }
    }
    consumed += data.length;
    if (data.length !== entry.uncompressed || consumed > HISTORY_LIMITS.expanded) throw new Error('The workbook entry size is invalid.');
    if (checksum(data) !== entry.crc) throw new Error('The workbook is damaged. Export its transaction sheet as CSV.');
    const xml = decoder.decode(data);
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('Workbook XML declarations are not supported.');
    const document = new DOMParser().parseFromString(xml, 'application/xml');
    if (document.getElementsByTagName('parsererror').length) throw new Error('The workbook XML is invalid.');
    return document;
  };
}
const elements = (node, name) => [...node.getElementsByTagNameNS('*', name)];
export async function parseHistoryXlsx(buffer, signal) {
  const read = await unzipWorkbook(buffer, signal);
  const workbook = await read('xl/workbook.xml');
  const sheets = elements(workbook, 'sheet');
  if (!sheets.length) throw new Error('The workbook has no worksheets.');
  const first = sheets[0], id = first.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || first.getAttribute('r:id');
  const relations = await read('xl/_rels/workbook.xml.rels');
  const relation = elements(relations, 'Relationship').find(item => item.getAttribute('Id') === id);
  if (!relation || relation.getAttribute('TargetMode') === 'External') throw new Error('External worksheets are not supported.');
  const target = relation.getAttribute('Target') || '';
  const path = target.startsWith('/xl/') ? target.slice(1) : `xl/${target}`;
  if (!/^xl\/[a-zA-Z0-9_./-]+\.xml$/.test(path) || path.split('/').includes('..')) throw new Error('The worksheet path is invalid.');
  const sheet = await read(path);
  let shared;
  if (elements(sheet, 'c').some(cell => cell.getAttribute('t') === 's')) shared = elements(await read('xl/sharedStrings.xml'), 'si').map(item => elements(item, 't').map(t => t.textContent).join(''));
  const rows = [];
  for (const sourceRow of elements(sheet, 'row')) {
    checkAbort(signal);
    const row = [];
    for (const cell of elements(sourceRow, 'c')) {
      const ref = cell.getAttribute('r')?.match(/^([A-Z]+)[1-9]\d*$/);
      if (!ref) throw new Error('The workbook contains an invalid cell reference.');
      let col = 0; for (const letter of ref[1]) col = col * 26 + letter.charCodeAt(0) - 64;
      if (col > HISTORY_LIMITS.columns) throw new Error('Use a file with at most 128 columns.');
      const raw = elements(cell, 'v')[0]?.textContent ?? '';
      if (cell.getAttribute('t') === 's' && !/^\d+$/.test(raw)) throw new Error('The workbook contains an invalid shared-string reference.');
      const type = cell.getAttribute('t');
      const value = type === 's' ? shared?.[Number(raw)] : type === 'inlineStr' ? elements(cell, 't').map(t => t.textContent).join('') : raw;
      if (value == null || String(value).length > 20000) throw new Error('The workbook contains an invalid or oversized cell.');
      row[col - 1] = value;
    }
    const dense = Array.from({ length: row.length }, (_, i) => row[i] ?? '');
    if (dense.some(value => value.trim())) rows.push(dense);
    if (rows.length > HISTORY_LIMITS.rows + 1) throw new Error('Use at most 50,000 historical transactions.');
  }
  return { rows, sheet: first.getAttribute('name') || 'First worksheet', sheets: sheets.length };
}

function amountValue(value) {
  let input = String(value ?? '').trim();
  if (!input) return null;
  input = input.replace(/^[A-Za-z]{3}\s+|\s+[A-Za-z]{3}$/g, '').trim();
  if (/^\(.*\)$/.test(input)) input = `-${input.slice(1,-1)}`;
  if (!/^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(input)) return null;
  const number = Number(input.replaceAll(',', ''));
  return Number.isFinite(number) && Math.abs(number) <= 1e15 ? number : null;
}
function* companyAnalysis({ rows, sheet = null, sheets = 1 }) {
  if (!rows.length || rows.length < 2) throw new Error('Add a header and at least one historical transaction.');
  const headers = rows[0].map(heading);
  if (new Set(headers.filter(Boolean)).size !== headers.filter(Boolean).length) throw new Error('Column headings must be unique.');
  const index = Object.fromEntries(Object.entries(aliases).map(([key, names]) => {
    const matches = headers.map((h,i) => names.includes(h) || (key === 'amount' && amountHeaderCurrency(h)) ? i : -1).filter(i=>i>=0);
    // Category is descriptive only: the first matching heading is used.
    if (matches.length > 1 && key !== 'category') throw new Error(`More than one ${key} column was found. Keep one clear ${key} heading.`);
    return [key, matches[0] ?? -1];
  }));
  if (index.amount < 0) throw new Error('Add an Amount column. Vendor and Currency columns are optional.');
  const headerCurrency = amountHeaderCurrency(headers[index.amount]);
  const vendors = new Map(), currencies = new Map(), categories = new Map(); let missingAmounts = 0, missingVendors = 0;
  const records = rows.slice(1).filter(row => row.some(value => String(value ?? '').trim()));
  if (!records.length) throw new Error('No historical transaction rows were found.');
  let processed = 0, attentionRows = 0;
  for (const row of records) {
    const vendor = String(row[index.vendor] ?? '').trim().replace(/\s+/g, ' ');
    if (vendor) { const key = vendor.toLocaleLowerCase('en-US'); const item = vendors.get(key) || { name: vendor, count: 0, currencies: {} }; item.count++; vendors.set(key, item); } else missingVendors++;
    const category = index.category < 0 ? '' : String(row[index.category] ?? '').trim().replace(/\s+/g, ' ');
    if (category) { const key = category.toLocaleLowerCase('en-US'); const item = categories.get(key) || { name: category, count: 0 }; item.count++; categories.set(key, item); }
    const amount = amountValue(row[index.amount]);
    if (amount === null) { missingAmounts++; attentionRows++; }
    else {
      const rawCurrency = String(row[index.currency] ?? '').trim().toUpperCase();
      // Amounts without a valid ISO-style code remain an explicit unspecified group.
      const cellCurrency = String(row[index.amount] ?? '').trim().match(/^([A-Za-z]{3})\s+|\s+([A-Za-z]{3})$/);
      const declaredCurrency = /^[A-Z]{3}$/.test(rawCurrency) ? rawCurrency : '';
      const currenciesDeclared = [declaredCurrency, headerCurrency, (cellCurrency?.[1] || cellCurrency?.[2] || '').toUpperCase()].filter(Boolean);
      if (new Set(currenciesDeclared).size > 1) throw new Error('A currency value conflicts with the amount column or amount text. Check the file.');
      const currency = currenciesDeclared[0] || '';
      if (!vendor || !knownCurrencies.has(currency)) attentionRows++;
      const values = currencies.get(currency) || []; values.push(amount); currencies.set(currency, values);
      if (vendor) {
        const item = vendors.get(vendor.toLocaleLowerCase('en-US'));
        const group = item.currencies[currency] ||= { count: 0, total: 0, min: amount, max: amount };
        group.count++; group.total += amount; group.min = Math.min(group.min, amount); group.max = Math.max(group.max, amount); group.average = group.total / group.count;
      }
    }
    processed++;
    if (processed % 250 === 0 || processed === records.length) yield {
      stage: 3, processed, total: records.length, validated: processed - attentionRows,
      attention: attentionRows, missingVendors, categoryCount: categories.size,
      vendors: structuredClone([...vendors.values()]),
      totals: [...currencies].map(([currency, values]) => ({ currency, total: values.reduce((a,b)=>a+b,0) })),
    };
  }
  if (!currencies.size) throw new Error('No valid amounts were found. Use numbers such as 1250.50 or "1,250.50".');
  const groups = [...currencies].map(([currency, values]) => { values.sort((a,b)=>a-b); const middle = Math.floor(values.length / 2); return { currency, total: values.reduce((a,b)=>a+b,0), count: values.length, median: values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2, min: values[0], max: values.at(-1), values }; }).sort((a,b)=>b.count-a.count || a.currency.localeCompare(b.currency));
  yield { stage: 4 };
  const activity = [...vendors.values()].sort((a,b)=>b.count-a.count || a.name.localeCompare(b.name));
  const primary = groups[0];
  const bins = primary.min === primary.max ? [{ name: String(primary.min), count: primary.count }] : Array.from({length:5},(_,i)=>({name:`${(primary.min + (primary.max-primary.min)*i/5).toLocaleString('en-US',{maximumFractionDigits:2})}–${(primary.min+(primary.max-primary.min)*(i+1)/5).toLocaleString('en-US',{maximumFractionDigits:2})}`,count:0}));
  if (bins.length > 1) for(const value of primary.values) bins[Math.min(4,Math.floor((value-primary.min)/(primary.max-primary.min)*5))].count++;
  const amountChart = { key: 'amounts', title:`Amount distribution${primary.currency ? ` · ${primary.currency}` : ''}`, unit:'transactions', items:bins };
  const vendorChart = activity.length ? { key: 'vendors', title:'Vendor activity', unit:'transactions', items:activity.slice(0,5) } : null;
  yield { stage: 5 };
  const categoryRanking = [...categories.values()].sort((a,b)=>b.count-a.count || a.name.localeCompare(b.name));
  // A category chart is shown only when the file actually carries more than one category.
  const categoryChart = categoryRanking.length > 1 ? { key: 'categories', title:'Category distribution', unit:'transactions', items:categoryRanking.slice(0,5) } : null;
  yield { stage: 6 };
  return { vendors: activity, records: records.length, vendorCount: vendors.size, mostFrequent: activity[0]?.name || null, typical: primary.median, currency: primary.currency,
    chart: vendorChart ?? amountChart,
    charts: [vendorChart, bins.length > 1 ? amountChart : null, categoryChart].filter(Boolean).slice(0, 3),
    categoryCount: categories.size,
    validatedRows: records.length - attentionRows, attentionRows, missingAmounts, missingVendors, amountCount: records.length - missingAmounts, sheet, sheets,
    currencies: groups.map(({ values: _values, ...group }) => group), columns: { amount: rows[0][index.amount], vendor: index.vendor < 0 ? null : rows[0][index.vendor], category: index.category < 0 ? null : rows[0][index.category], currency: index.currency < 0 ? (headerCurrency ? `${rows[0][index.amount]} (currency in heading)` : null) : rows[0][index.currency] } };
}

export function analyzeCompanyHistory(table) {
  const work = companyAnalysis(table);
  let step; do { step = work.next(); } while (!step.done);
  return step.value;
}
const yieldForPaint = () => new Promise(resolve => setTimeout(resolve, 0));

export async function readCompanyHistory(file, { signal, onProgress = () => {} } = {}) {
  onProgress({ stage: 0, processed: 0, total: null, vendors: [], totals: [], validated: 0, attention: 0, categoryCount: 0 });
  checkAbort(signal);
  if (!file || !/\.(csv|xlsx)$/i.test(file.name)) throw new Error('Choose a CSV or XLSX transaction file.');
  if (!file.size || file.size > HISTORY_LIMITS.bytes) throw new Error('Choose a non-empty file up to 10 MiB.');
  const buffer = await file.arrayBuffer(); checkAbort(signal);
  onProgress({ stage: 1 });
  await yieldForPaint();
  const table = /\.csv$/i.test(file.name) ? parseHistoryCsv(decoder.decode(buffer)) : await parseHistoryXlsx(buffer, signal);
  checkAbort(signal);
  onProgress({ stage: 2, total: table.rows.length - 1 });
  await yieldForPaint();
  const work = companyAnalysis(table);
  while (true) {
    checkAbort(signal);
    const step = work.next();
    if (step.done) { onProgress({ stage: 7 }); return step.value; }
    onProgress(step.value);
    await yieldForPaint();
  }
}
