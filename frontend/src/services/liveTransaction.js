import { apiClient } from './apiClient.js';

export const canRunLiveTransaction = (role) => ['ADMIN', 'SUPERVISOR'].includes(role);
export const LIVE_RULES = Object.freeze({
  segregation_of_duties: 'Segregation of Duties', approval_limits: 'Approval Limits',
  duplicate_payment: 'Duplicate Payments', invoice_splitting: 'Invoice Splitting', ghost_vendors: 'Ghost Vendors',
});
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
const exampleInvoice = () => `INV-EXPO-${crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase()}`;
export const emptyLiveTransaction = () => ({ id: newLiveTransactionId(), vendor_name: '', vendor_id: '', amount: '', currency: 'SAR', category: '', invoice_number: '', created_by: '', approved_by: '', approver_role: '', approval_limit: '', timestamp: '' });
// Input-only examples. Each fills every rule-relevant field so no control is
// skipped merely for missing data. The server alone decides the outcome.
export const LIVE_EXAMPLES = Object.freeze({
  purchase: { label: 'Standard purchase', description: 'Routine supply order approved by a manager.', fields: () => ({
    vendor_name: 'Example office supplier', vendor_id: 'EXAMPLE-OFFICE-01', invoice_number: exampleInvoice(), category: 'Office Supplies',
    amount: '250', currency: 'SAR', created_by: 'clerk.ahmed', approved_by: 'manager.sara', approver_role: 'Finance Manager', approval_limit: '5000', timestamp: localDateTimeInput() }) },
  approval: { label: 'Approval-control example', description: 'Amount entered above the stated approval limit.', fields: () => ({
    vendor_name: 'Example equipment supplier', vendor_id: 'EXAMPLE-EQUIP-02', invoice_number: exampleInvoice(), category: 'Equipment',
    amount: '1500', currency: 'SAR', created_by: 'buyer.lina', approved_by: 'supervisor.khalid', approver_role: 'Department Supervisor', approval_limit: '1000', timestamp: localDateTimeInput() }) },
  vendor: { label: 'Vendor-review example', description: 'Supplier ID that may not be in the approved registry.', fields: () => ({
    vendor_name: 'Example new supplier', vendor_id: 'EXAMPLE-NEW-SUPPLIER', invoice_number: exampleInvoice(), category: 'Services',
    amount: '750', currency: 'SAR', created_by: 'clerk.noura', approved_by: 'manager.faisal', approver_role: 'Finance Manager', approval_limit: '5000', timestamp: localDateTimeInput() }) },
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
