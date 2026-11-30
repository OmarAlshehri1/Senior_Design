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
export const emptyLiveTransaction = () => ({ id: newLiveTransactionId(), vendor_name: '', vendor_id: '', amount: '', currency: 'SAR', category: '', invoice_number: '', created_by: '', approved_by: '', approver_role: '', approval_limit: '', timestamp: '' });
export const LIVE_EXAMPLES = Object.freeze({
  purchase: { label: 'Standard purchase', fields: { vendor_name: 'Example office supplier', amount: '250', category: 'Office Supplies' } },
  approval: { label: 'Approval review example', fields: { vendor_name: 'Example equipment supplier', amount: '1500', category: 'Equipment', approval_limit: '1000', created_by: 'example-preparer', approved_by: 'example-approver', approver_role: 'Manager' } },
  vendor: { label: 'Vendor review example', fields: { vendor_name: 'Example new supplier', vendor_id: 'EXAMPLE-SUPPLIER', amount: '750', category: 'Services' } },
});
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
