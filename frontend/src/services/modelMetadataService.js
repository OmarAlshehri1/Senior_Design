import { apiClient } from './apiClient.js';

export function createModelMetadataService(client = apiClient) {
  return Object.freeze({
    async get({ signal } = {}) {
      const data = await client.get('/system/dataset', { signal });
      // Deliberately retain only model metadata, never dataset totals or transactions.
      const safeText = (value) => typeof value === 'string' && value.trim() ? value.trim().slice(0, 300) : null;
      return {
        version: safeText(data?.model_version),
        status: safeText(data?.model_status),
        interpretation: safeText(data?.ai_score_interpretation),
      };
    },
  });
}
export const modelMetadataService = createModelMetadataService();
