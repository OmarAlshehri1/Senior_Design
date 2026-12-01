import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { RETAIL_EVIDENCE, PAYMENTS_EVIDENCE, exampleRisk } from '../src/model/modelEvidence.js';
import { createModelMetadataService } from '../src/services/modelMetadataService.js';
import { getNavigationState } from '../src/auth/navigationConfig.js';
import { resolvePreviewRouteAccess } from '../src/auth/routeAccess.js';
let vite, components;
before(async () => {
  vite = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } });
  components = await vite.ssrLoadModule('/src/pages/AIModel.jsx');
});
after(async () => { await vite?.close(); });
const render = (Component, props) => renderToStaticMarkup(h(MemoryRouter, null, h(Component, props)));
test('retail evidence matches every field in authoritative repository metrics', async () => {
  const metrics = JSON.parse(await readFile(new URL('../../backend/models/isolation_forest_v1_metrics.json', import.meta.url)));
  for (const [key, value] of Object.entries(RETAIL_EVIDENCE)) assert.equal(value, metrics[key], key);
});
test('retail presentation has split, exclusion, detection/FPR values and exact percentile threshold semantics', () => {
  const html = render(components.ModelEvidence);
  for (const value of ['1.0.0', '7,000', '1,500', 'Excluded: 1 unlabeled transaction', '90.74%', '3.30%', '87.04%', '3.45%', 'Detection Rate', 'False Positive Rate', 'at or above 90.6', 'rounded percentile', 'training reference severities']) assert.ok(html.includes(value), value);
  assert.doesNotMatch(html, /Accuracy|AI detected fraud|Last trained|type="datetime|>Train Model<|>Retrain<|>Start Training<|>Upload Training Dataset</i);
  assert.match(html, /Offline controlled training/);
  assert.match(html, /Runtime model status unavailable/);
});
test('runtime read uses only system dataset metadata, propagates abort signal and excludes population data', async () => {
  const signal = new AbortController().signal;
  const service = createModelMetadataService({ get: async (path, options) => { assert.equal(path, '/system/dataset'); assert.equal(options.signal, signal); return { model_version: ' 1.0.0 ', model_status: 'READY', ai_score_interpretation: 'Rank', transaction_count: 999, items: ['private'] }; } });
  assert.deepEqual(await service.get({ signal }), { version: '1.0.0', status: 'READY', interpretation: 'Rank', currency: null });
  const usd = createModelMetadataService({ get: async () => ({ model_version: 'm', currency: 'USD', transaction_count: 9 }) });
  assert.equal((await usd.get()).currency, 'USD', 'the scoring currency is kept so the live form can match the model');
  assert.deepEqual(await createModelMetadataService({ get: async () => ({ enabled: false }) }).get(), { version: null, status: null, interpretation: null, currency: null });
  await assert.rejects(createModelMetadataService({ get: async () => { throw new Error('offline'); } }).get(), /offline/);
});
test('runtime readiness never implies recent training; absent and unknown versions remain explicit', () => {
  const ready = render(components.RuntimeModelCard, { metadata: { version: '1.0.0', status: 'READY' } });
  assert.match(ready, /Ready for inference/); assert.match(ready, /does not provide an artifact hash/);
  const unknown = render(components.RuntimeModelCard, { metadata: { version: 'another-version', status: 'UNAVAILABLE' } });
  assert.match(unknown, /no evaluation evidence/); assert.doesNotMatch(unknown, />Ready for inference</);
  assert.match(render(components.RuntimeModelCard, {}), /Refresh model status/);
});
test('Payments provenance and candidate counts are separate from retail labeled performance', async () => {
  const html = render(components.RuntimeModelCard, { metadata: { version: PAYMENTS_EVIDENCE.version, status: 'READY' } });
  for (const value of ['199,092', '49,614', '99.51', '488', 'No independently verified fraud labels', 'hash-verified', 'without calendar features']) assert.ok(html.includes(value), value);
  assert.doesNotMatch(html, /90.74%|87.04%|3.45%|7,000|1,500|90.6/);
  const doc = await readFile(new URL('../../docs/PAYMENTS_PRIMARY_DATASET_RELEASE.md', import.meta.url), 'utf8');
  for (const value of ['199,092', '49,614', '99.51', '488', PAYMENTS_EVIDENCE.version]) assert.ok(doc.includes(value));
});
test('example calculation is labeled and links to the real Dashboard flow', () => {
  assert.deepEqual(exampleRisk(80, 70), { score: 76, level: 'HIGH' });
  assert.deepEqual(exampleRisk(0, 0), { score: 0, level: 'LOW' });
  assert.deepEqual(exampleRisk(50, 50), { score: 50, level: 'MEDIUM' });
  assert.deepEqual(exampleRisk(75, 75), { score: 75, level: 'HIGH' });
  const html = render(components.ModelExample);
  assert.match(html, /Example calculation/); assert.match(html, /does not run inference/);
  assert.match(html, />76<\/output>/); assert.doesNotMatch(html, /Run a live transaction/, 'live transactions belong to Dashboard / Transactions');
  assert.match(html, /type="range"/);
});
test('AI Model route and navigation reuse manager permissions; Auditor has neither access nor link', () => {
  for (const role of ['ADMIN', 'SUPERVISOR', 'AUDITOR']) {
    const link = getNavigationState(role).flatMap((group) => group.links).find((item) => item.to === '/ai-model');
    assert.equal(Boolean(link), role !== 'AUDITOR');
    assert.equal(resolvePreviewRouteAccess('/ai-model', role), role === 'AUDITOR' ? 'FORBIDDEN' : 'ALLOWED');
  }
});
test('retail features retain source-defined signals without invented device/location fields', async () => {
  const html = render(components.ModelEvidence);
  for (const value of ['approval limit', 'Hour and weekday', 'Category, currency and approver role', 'same actor', 'Duplicate-payment history', 'invoice-splitting window', 'vendor registration', 'Availability indicators']) assert.ok(html.includes(value), value);
  assert.doesNotMatch(html, /IP address|device fingerprint|geolocation/i);
  const features = await readFile(new URL('../../backend/app/services/anomaly_features.py', import.meta.url), 'utf8');
  for (const feature of ['amount_log', 'amount_to_limit_log', 'hour_sin', 'weekday_cos', 'category', 'currency', 'approver_role', 'same_actor', 'duplicate_history_count_log', 'window_total_amount_log', 'vendor_registered', 'vendor_active']) assert.ok(features.includes(feature));
});
