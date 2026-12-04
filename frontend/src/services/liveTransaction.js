import { apiClient } from './apiClient.js';

export const canRunLiveTransaction = (role) => ['ADMIN', 'SUPERVISOR'].includes(role);
export const LIVE_RULES = Object.freeze({
  segregation_of_duties: 'Segregation of Duties', approval_limits: 'Approval Limits',
  duplicate_payment: 'Duplicate Payments', invoice_splitting: 'Invoice Splitting', ghost_vendors: 'Ghost Vendors',
});
// Stored ID keeps live provenance (EXPO-<date>-<hex>); the UI presents it as a
// normal TR- reference through transactionReference().
export function newLiveTransactionId() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const date = ['year', 'month', 'day'].map((key) => parts.find((part) => part.type === key).value).join('');
  return `EXPO-${date}-${crypto.randomUUID().replaceAll('-', '').slice(0, 20).toUpperCase()}`;
}
// Local wall-clock time in the `datetime-local` input format (seconds precision).
export function localDateTimeInput(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
// The active Payments model scores USD only; the form defaults to the model
// currency so a presenter cannot silently lose the AI score.
export const DEFAULT_LIVE_CURRENCY = 'USD';
const usd = { currency: DEFAULT_LIVE_CURRENCY };
const invoice = (prefix) => `${prefix}${crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase()}`;
export const emptyLiveTransaction = (currency = DEFAULT_LIVE_CURRENCY) => ({ id: newLiveTransactionId(), vendor_name: '', vendor_id: '', amount: '', currency, category: '', invoice_number: '', created_by: '', approved_by: '', approver_role: '', approval_limit: '', timestamp: '' });

// Presentation presets. Each fills every rule input with values shaped like the
// connected Payments records (registered vendor IDs, AUD-/SUP- actors and their
// recorded approval limits). They describe inputs only; the server alone
// decides control outcomes, the AI score and the combined risk.
export const LIVE_EXAMPLES = Object.freeze({
  purchase: { label: 'Routine payment', description: 'Registered supplier, within the approver’s limit.', fields: () => ({
    vendor_name: 'HERC RENTALS INC', vendor_id: 'V-0025580', invoice_number: invoice('CVIP26'), category: 'Equipment rental',
    amount: '2450.00', ...usd, created_by: 'AUD-04', approved_by: 'SUP-01', approver_role: 'SUPERVISOR', approval_limit: '10000', timestamp: localDateTimeInput() }) },
  approval: { label: 'Above approval limit', description: 'Amount entered above the approver’s recorded limit.', fields: () => ({
    vendor_name: 'CDW GOVERNMENT, LLC.', vendor_id: 'V-0000834', invoice_number: invoice('PVCI26'), category: 'IT equipment',
    amount: '198415.65', ...usd, created_by: 'AUD-06', approved_by: 'SUP-01', approver_role: 'SUPERVISOR', approval_limit: '10000', timestamp: localDateTimeInput() }) },
  vendor: { label: 'Unregistered supplier', description: 'Supplier ID that is not in the approved-vendor registry.', fields: () => ({
    vendor_name: 'NORTHLINE TRADING SERVICES', vendor_id: 'V-9900417', invoice_number: invoice('NTS-'), category: 'Consulting',
    amount: '21269.62', ...usd, created_by: 'SUP-01', approved_by: 'SUP-01', approver_role: 'SUPERVISOR', approval_limit: '10000', timestamp: localDateTimeInput() }) },
  combined: { label: 'Multiple control issues', description: 'Self-approved, above limit, unregistered supplier.', fields: () => ({
    vendor_name: 'BRIGHTPATH LOGISTICS GROUP', vendor_id: 'V-9900583', invoice_number: invoice('BPL-'), category: 'Logistics',
    amount: '86400.00', ...usd, created_by: 'SUP-02', approved_by: 'SUP-02', approver_role: 'SUPERVISOR', approval_limit: '25000', timestamp: localDateTimeInput() }) },
});

export const LIVE_FIELD_LABELS = Object.freeze({
  id: 'Transaction ID', vendor_name: 'Vendor', vendor_id: 'Vendor ID', amount: 'Amount', currency: 'Currency', category: 'Category',
  invoice_number: 'Invoice number', created_by: 'Created by', approved_by: 'Approved by', approver_role: 'Approver role',
  approval_limit: 'Approval limit', timestamp: 'Date and time',
});

// Mirrors backend app/services/rule_eligibility.py. Reports whether required
// inputs are present only; history and registry context are checked server-side.
const LIVE_RULE_INPUTS = Object.freeze({
  segregation_of_duties: { all: ['created_by', 'approved_by'], any: [] },
  approval_limits: { all: ['amount', 'approval_limit'], any: [] },
  duplicate_payment: { all: ['invoice_number', 'amount'], any: [['vendor_id', 'vendor_name']] },
  invoice_splitting: { all: ['timestamp', 'amount', 'approval_limit'], any: [['vendor_id', 'vendor_name']] },
  ghost_vendors: { all: [], any: [['vendor_id', 'vendor_name']] },
});
export function liveInputReadiness(form) {
  const present = (key) => typeof form?.[key] === 'string' ? form[key].trim() !== '' : form?.[key] != null;
  return Object.entries(LIVE_RULE_INPUTS).map(([key, rule]) => {
    const missing = [...rule.all.filter((field) => !present(field)), ...rule.any.filter((group) => !group.some(present)).map((group) => group.join(' or '))];
    return { key, name: LIVE_RULES[key], ready: missing.length === 0, missing };
  });
}

// Everything the presenter must fix before submitting, in plain language. A
// transaction is only sent when all five controls and the AI score can run, so
// it can never become "Not evaluated" merely because inputs were omitted.
export function livePreflight(form, { modelCurrency = DEFAULT_LIVE_CURRENCY } = {}) {
  const issues = [];
  const missing = new Set(liveInputReadiness(form).flatMap((rule) => rule.missing));
  for (const field of missing) {
    issues.push(field.includes(' or ') ? 'Vendor or vendor ID is required.' : `${LIVE_FIELD_LABELS[field] ?? field} is required.`);
  }
  const amount = Number(String(form?.amount ?? '').trim());
  if (String(form?.amount ?? '').trim() && !(Number.isFinite(amount) && amount > 0)) issues.push('Amount must be greater than zero.');
  const currency = String(form?.currency ?? '').trim().toUpperCase();
  if (modelCurrency && currency && currency !== modelCurrency) {
    issues.push(`The AI model scores ${modelCurrency} payments only. Use ${modelCurrency} so combined risk can be calculated.`);
  }
  return [...new Set(issues)];
}

export function liveTransactionPayload(form) {
  if (!form.id.trim() || form.id.trim().length > 50) throw new Error('Enter a transaction ID of up to 50 characters.');
  const payload = { id: form.id.trim(), currency: form.currency.trim().toUpperCase() };
  if (!/^[A-Z]{3}$/.test(payload.currency)) throw new Error('Enter a three-letter currency code.');
  for (const key of ['vendor_name', 'vendor_id', 'category', 'invoice_number', 'created_by', 'approved_by', 'approver_role']) payload[key] = form[key].trim() || null;
  for (const key of ['amount', 'approval_limit']) {
    const value = form[key].trim();
    if (value && (!Number.isFinite(Number(value)) || Number(value) < 0)) throw new Error(`${key === 'amount' ? 'Amount' : 'Approval limit'} must be a non-negative number.`);
    payload[key] = value ? Number(value) : null;
  }
  const timestamp = form.timestamp ? new Date(form.timestamp) : null;
  if (timestamp && Number.isNaN(timestamp.getTime())) throw new Error('Enter a valid timestamp.');
  payload.timestamp = timestamp?.toISOString() ?? null;
  return payload;
}
export function liveTransactionError(error) {
  if ([400, 422].includes(error.status)) return 'The transaction was not accepted. Check the entered fields and declared values before retrying.';
  if (error.status === 401) return 'Your session has expired. Sign in again before processing a transaction.';
  if (error.status === 403) return 'You do not have permission to create transactions.';
  if (error.status === 409) return 'This transaction ID already exists. Choose a new ID before retrying.';
  return 'The result could not be confirmed. The transaction may have been saved. Check Transactions using this ID before retrying; no automatic retry was made.';
}
export function createLiveTransactionService(client = apiClient, now = () => performance.now()) {
  return Object.freeze({
    async process(payload) {
      const started = now();
      // A single explicit POST. Failed or ambiguous requests are never retried here.
      const transaction = await client.post('/transactions', payload);
      const responseTimeMs = now() - started;
      return { transaction, responseTimeMs };
    },
  });
}
export const liveTransactionService = createLiveTransactionService();
