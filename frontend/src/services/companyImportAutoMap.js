import { IMPORT_FIELDS, restoreImportMapping } from './companyImportMapping.js';

// Automatic column mapping for Import Transactions. It only proposes a
// mapping; the backend still validates every row before anything is imported,
// and any row it rejects stops the import for review.

const normalize = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Known header spellings per system field (normalized). Order matters: the first
// alias that matches wins, and a column is never used twice.
export const COLUMN_ALIASES = Object.freeze({
  identity: ['transaction id', 'transaction reference', 'transaction ref', 'transaction number', 'transaction no', 'txn id', 'txn ref',
    'payment id', 'payment reference', 'reference', 'reference number', 'ref', 'record id', 'document number', 'voucher number', 'voucher', 'id'],
  timestamp: ['timestamp', 'transaction date', 'transaction datetime', 'transaction time', 'date time', 'datetime', 'payment date',
    'posting date', 'check date', 'invoice date', 'created at', 'date'],
  amount: ['amount', 'total amount', 'transaction amount', 'payment amount', 'check amount', 'net amount', 'gross amount', 'value', 'total'],
  currency: ['currency', 'currency code', 'ccy', 'cur'],
  vendor_id: ['vendor id', 'supplier id', 'vendor code', 'supplier code', 'vendor number', 'supplier number', 'vendor ref', 'supplier reference', 'vendor reference'],
  vendor_name: ['vendor name', 'supplier name', 'vendor', 'supplier', 'payee', 'payee name', 'merchant', 'beneficiary'],
  invoice_number: ['invoice number', 'invoice no', 'invoice id', 'invoice ref', 'invoice reference', 'invoice', 'bill number'],
  created_by: ['created by', 'requested by', 'entered by', 'prepared by', 'requester', 'initiated by', 'creator'],
  approved_by: ['approved by', 'approver', 'authorized by', 'authorised by', 'approver name'],
  approval_limit: ['approval limit', 'approver limit', 'authorization limit', 'authorisation limit', 'approval threshold'],
  approver_role: ['approver role', 'approved by role', 'approver title', 'approver position'],
  category: ['category', 'expense category', 'department', 'cost center', 'cost centre', 'expense type', 'spend category'],
});

// "amount_sar" / "amount (usd)" → amount column with a currency in its name.
const AMOUNT_WITH_CURRENCY = /^(?:amount|total|value|total amount|net amount)\s+([a-z]{3})$/;

function matchColumns(columns) {
  const byName = new Map(columns.map((column) => [normalize(column), column]));
  const used = new Set();
  const take = (aliases) => {
    for (const alias of aliases) {
      const column = byName.get(alias);
      if (column && !used.has(column)) { used.add(column); return column; }
    }
    return '';
  };
  const identity = take(COLUMN_ALIASES.identity);
  const mapped = {};
  let headerCurrency = null;
  for (const field of Object.keys(IMPORT_FIELDS)) {
    let column = take(COLUMN_ALIASES[field]);
    if (!column && field === 'amount') {
      column = columns.find((name) => !used.has(name) && AMOUNT_WITH_CURRENCY.test(normalize(name))) ?? '';
      if (column) { used.add(column); headerCurrency = AMOUNT_WITH_CURRENCY.exec(normalize(column))[1].toUpperCase(); }
    }
    if (column) mapped[field] = column;
  }
  return { identity, columns: mapped, headerCurrency };
}

const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const ISO_LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/;
const SPACE_LOCAL = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const SPACE_LOCAL_MINUTES = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const SLASH_DATE = /^(\d{1,2})\/(\d{1,2})\/\d{4}$/;

// Detects one declared time format that fits every sample value.
export function detectTimeFormat(values, timeZone) {
  const list = values.filter((value) => typeof value === 'string' && value.trim()).map((value) => value.trim());
  if (!list.length) return null;
  const all = (pattern) => list.every((value) => pattern.test(value));
  if (all(ISO_WITH_ZONE)) return { timeFormat: 'iso8601', timezone: '' };
  if (all(ISO_LOCAL) && timeZone) return { timeFormat: 'iso8601', timezone: timeZone };
  if (all(SPACE_LOCAL) && timeZone) return { timeFormat: '%Y-%m-%d %H:%M:%S', timezone: timeZone };
  if (all(SPACE_LOCAL_MINUTES) && timeZone) return { timeFormat: '%Y-%m-%d %H:%M', timezone: timeZone };
  if (all(DATE_ONLY)) return { timeFormat: '%Y-%m-%d', timezone: '' };
  if (all(SLASH_DATE)) {
    const parts = list.map((value) => SLASH_DATE.exec(value).slice(1).map(Number));
    if (parts.some(([first]) => first > 12)) return { timeFormat: '%d/%m/%Y', timezone: '' };
    return { timeFormat: '%m/%d/%Y', timezone: '' };
  }
  return null;
}

// Decimal / thousands separators that fit every sample amount.
export function detectNumberFormat(values) {
  const list = values.filter((value) => typeof value === 'string' && value.trim()).map((value) => value.trim().replace(/^[-+]/, ''));
  if (!list.length || list.every((value) => /^\d+(?:\.\d+)?$/.test(value))) return { decimal: '.', thousands: '' };
  if (list.every((value) => /^\d{1,3}(?:,\d{3})*(?:\.\d+)?$/.test(value))) return { decimal: '.', thousands: ',' };
  if (list.every((value) => /^\d{1,3}(?:\.\d{3})*(?:,\d+)?$/.test(value))) return { decimal: ',', thousands: '.' };
  if (list.every((value) => /^\d+(?:,\d+)?$/.test(value))) return { decimal: ',', thousands: '' };
  return null;
}

const samplesFor = (upload, column) => (Array.isArray(upload?.sample) ? upload.sample : [])
  .map((entry) => (entry && typeof entry === 'object' && entry.record && typeof entry.record === 'object' ? entry.record : entry)?.[column]);

// A saved mapping is reused only when every column it names is in this file.
function savedProfileFor(upload, profiles) {
  const columns = new Set(upload?.columns ?? []);
  for (const profile of profiles ?? []) {
    try {
      const restored = restoreImportMapping(profile);
      if (restored.identity && columns.has(restored.identity) && Object.values(restored.columns).every((column) => columns.has(column))) {
        return { ...restored, settings: { timezone: '', ...restored.settings }, profileName: profile.name };
      }
    } catch { /* An unreadable profile is simply not reused. */ }
  }
  return null;
}

/**
 * Proposes a complete mapping for an uploaded file.
 * Returns { ready, identity, columns, settings, origin, reason }. `ready` is
 * false when the system cannot safely continue without the user.
 */
export function autoMapUpload(upload, { profiles = [], sourceId = '', timeZone = '' } = {}) {
  const saved = savedProfileFor(upload, profiles);
  if (saved) return { ready: true, origin: 'saved', profileName: saved.profileName, identity: saved.identity, columns: saved.columns, settings: saved.settings, reason: '' };
  const { identity, columns, headerCurrency } = matchColumns(Array.isArray(upload?.columns) ? upload.columns : []);
  const settings = { decimal: '.', thousands: '', timeFormat: 'iso8601', timezone: '', currencies: headerCurrency ?? '', actorNamespace: '', vendorNamespace: '', amountCurrency: columns.currency ? null : headerCurrency };
  const result = { ready: false, origin: 'automatic', identity, columns, settings, reason: '' };
  if (!identity) return { ...result, reason: 'No column clearly identifies each transaction.' };
  if (!columns.amount) return { ...result, reason: 'No amount column was recognized.' };
  if (!columns.timestamp) return { ...result, reason: 'No transaction date column was recognized.' };
  const time = detectTimeFormat(samplesFor(upload, columns.timestamp), timeZone);
  if (!time) return { ...result, reason: 'The transaction date format could not be recognized.' };
  const number = detectNumberFormat(samplesFor(upload, columns.amount));
  if (!number) return { ...result, reason: 'The amount format could not be recognized.' };
  // Currency codes present in the file are the supported list for this import.
  const codes = columns.currency
    ? [...new Set(samplesFor(upload, columns.currency).filter((value) => typeof value === 'string' && /^[A-Z]{3}$/.test(value.trim())).map((value) => value.trim()))]
    : [];
  // Identities from this file belong to this source's own identity systems.
  const namespace = sourceId ? `${sourceId}:file` : '';
  return {
    ...result, ready: true,
    settings: { ...settings, ...time, ...number, currencies: codes.length ? codes.join(',') : settings.currencies,
      actorNamespace: columns.created_by || columns.approved_by ? `${namespace}-actors` : '',
      vendorNamespace: columns.vendor_id ? `${namespace}-vendors` : '' },
  };
}
