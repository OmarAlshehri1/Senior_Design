import { apiClient } from '../services/apiClient.js';

// Explicit Admin/Supervisor audit-scope assignments. Every decision (who may
// manage whom, which targets exist, what an Auditor can read) is made by the
// backend; this client only sends referenced identifiers chosen from search.
export const AUDIT_SCOPE_TYPES = Object.freeze([
  Object.freeze({ key: 'VENDOR', label: 'Vendors', singular: 'Vendor', placeholder: 'Search vendor name or ID' }),
  Object.freeze({ key: 'CATEGORY', label: 'Categories / departments', singular: 'Category', placeholder: 'Search category or department' }),
  Object.freeze({ key: 'TRANSACTION', label: 'Transactions', singular: 'Transaction', placeholder: 'Search transaction ID or vendor' }),
]);

export function createAuditScopeService(client = apiClient) {
  return Object.freeze({
    list: (auditorId, options = {}) => client.get(`/audit-scope/auditors/${encodeURIComponent(auditorId)}`, options),
    assign: (auditorId, scopeType, target) => client.post(`/audit-scope/auditors/${encodeURIComponent(auditorId)}`, { scope_type: scopeType, target }),
    revoke: (assignmentId) => client.delete(`/audit-scope/assignments/${encodeURIComponent(assignmentId)}`),
    search: (scopeType, search, options = {}) => client.get('/audit-scope/targets', {
      ...options, query: { scope_type: scopeType, search: search?.trim() || undefined, limit: 20 },
    }),
  });
}

export const auditScopeService = createAuditScopeService();

export function groupAssignments(items = []) {
  const groups = Object.fromEntries(AUDIT_SCOPE_TYPES.map((type) => [type.key, []]));
  for (const item of Array.isArray(items) ? items : []) if (groups[item?.scope_type]) groups[item.scope_type].push(item);
  return groups;
}

export function auditScopeError(error) {
  if (error?.status === 409) return 'This target is already assigned to the auditor.';
  if (error?.status === 403) return 'You can manage audit scope only for active auditors in your team.';
  if (error?.status === 404) return 'That target is no longer available. Search again.';
  if (error?.status === 422) return 'Choose a target from the search results.';
  return 'The audit scope could not be updated. Try again.';
}

// Readable secondary text for a target; raw identifiers stay secondary.
export function targetDetail(type, target = {}) {
  if (!target) return 'Target unavailable';
  if (type === 'VENDOR') return [target.vendor_id && `ID ${target.vendor_id}`, target.monitoring_status && target.monitoring_status !== 'NORMAL' ? target.monitoring_status.toLowerCase() : null, target.dataset_active === false ? 'archived dataset' : null].filter(Boolean).join(' · ');
  if (type === 'CATEGORY') return [Number.isFinite(target.transactions) ? `${target.transactions.toLocaleString('en-US')} transactions` : null, target.dataset_active === false ? 'archived dataset' : null].filter(Boolean).join(' · ');
  const amount = target.amount != null ? `${Number(target.amount).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${target.currency ?? ''}`.trim() : null;
  return [target.vendor_name, amount, target.category, target.dataset_active === false ? 'archived dataset' : null].filter(Boolean).join(' · ');
}
