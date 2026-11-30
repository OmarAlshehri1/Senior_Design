// Reuse the local authenticated app and read-only adapters, never a remote API.
import './assignedWorkBrowser.jsx';
import { apiClient } from './assignedWorkApi.js';
const f = window.fixture;
f.model = { model_version: '1.0.0', model_status: 'READY', ai_score_interpretation: 'Retail percentile rank' };
f.modelFails = false;
const previousGet = apiClient.get;
apiClient.get = async (path, options) => {
  if (path !== '/system/dataset') return previousGet(path, options);
  f.calls.push({ path, who: { ...f.identity } });
  if (f.modelFails) throw new Error('Local metadata unavailable');
  return f.model;
};
