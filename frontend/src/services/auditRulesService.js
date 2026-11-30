import { apiClient } from './apiClient.js';
import { adaptAuditRuleCollection } from '../adapters/auditRuleAdapter.js';

export function createAuditRulesService(client = apiClient) {
  // The rule catalog is static across identities; keep it outside scoped view state.
  let catalog = null;
  return Object.freeze({
    async list(options = {}) {
      if (Object.keys(options).length) return adaptAuditRuleCollection(await client.get('/audit-rules', options));
      if (!catalog) catalog = client.get('/audit-rules', options).then(adaptAuditRuleCollection)
        .catch((error) => { catalog = null; throw error; });
      return structuredClone(await catalog);
    },
  });
}

export const auditRulesService = createAuditRulesService();
