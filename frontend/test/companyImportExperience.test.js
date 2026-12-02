import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';

let vite, view;
before(async () => {
  vite = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)),
    plugins: [react()], appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] } });
  view = await vite.ssrLoadModule('/src/components/feed/FeedResults.jsx');
});
after(async () => { await vite?.close(); });
const render = (component, props) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(component, props)));

test('progress renders every authoritative count even for the formerly overridden batch', () => {
  const progress = { id: 'f948a097-78d5-47aa-a69e-790ca94763c5', total: 37, inserted: 31, duplicates: 6, completed: 19, pending: 12, blocked: 4, rejected: 2 };
  const html = render(view.ImportProgress, { progress, source: 'Company / A' });
  for (const key of ['total', 'inserted', 'completed', 'pending', 'blocked', 'rejected']) {
    assert.match(html, new RegExp(`<dt>${key}</dt><dd>${progress[key]}</dd>`));
  }
  assert.match(html, /Duplicates \/ reused<\/dt><dd>6/);
  assert.match(html, /<progress max="37" value="19"/);
  assert.match(html, /Processing transactions/);
  assert.match(html, /role="status"/);
  assert.doesNotMatch(html, /9,478|9478|Processing complete/);
});

test('progress separates initial loading, complete, blocked, and recoverable errors', () => {
  const base = { total: 12, completed: 12, pending: 0, blocked: 0, rejected: 0 };
  const initial = render(view.ImportProgress, { source: 'A' });
  assert.match(initial, /Loading processing progress/);
  assert.doesNotMatch(initial, /<progress|Processing complete/);
  const complete = render(view.ImportProgress, { source: 'A & B', progress: base });
  assert.match(complete, /Processing complete/);
  assert.match(complete, /Review analyzed transactions/);
  assert.match(complete, /href="\/feed-review\?source_id=A%20%26%20B"/);
  const blocked = render(view.ImportProgress, { source: 'A', progress: { ...base, blocked: 2 } });
  assert.match(blocked, /attention required/);
  assert.doesNotMatch(blocked, /<h2>Processing complete/);
  const failed = render(view.ImportProgress, { source: 'A', error: 'Offline', onRetry() {} });
  assert.match(failed, /role="alert"/);
  assert.match(failed, /Retry progress/);
});

test('zero or unknown totals never invent a progress percentage or missing counts', () => {
  for (const total of [0, undefined]) {
    const html = render(view.ImportProgress, { source: 'A', progress: { total, pending: 1 } });
    assert.doesNotMatch(html, /<progress|%/);
    assert.match(html, /<dt>completed<\/dt><dd>Unavailable/);
  }
});

test('preview preserves accepted, partial and rejected classifications and counts', () => {
  const html = render(view.PreviewCounts, { counts: { ACCEPTED: 11, PARTIAL: 7, REJECTED: 3 } });
  for (const [key, count] of Object.entries({ ACCEPTED: 11, PARTIAL: 7, REJECTED: 3 })) {
    assert.match(html, new RegExp(`<dt>${key}</dt><dd>${count}</dd>`));
  }
  assert.match(html, /Correction required/);
});

test('missing scores remain unavailable while a recorded zero remains zero', () => {
  for (const value of [null, undefined]) {
    assert.equal(render(view.Score, { value, unavailable: 'AI score unavailable' }), 'AI score unavailable');
    const html = render(view.RiskBadge, { row: { risk_score: value, risk_level: 'LOW' } });
    assert.match(html, /Unscored/);
    assert.doesNotMatch(html, /LOW|0\/100/);
  }
  assert.equal(render(view.Score, { value: 0 }), '0/100');
  for (const [score, level] of [[0, 'LOW'], [50, 'MEDIUM'], [75, 'HIGH']]) {
    assert.match(render(view.RiskBadge, { row: { risk_score: score, risk_level: level } }), new RegExp(`badge-${level.toLowerCase()}`));
  }
});

test('collection states separate loading, refreshing, empty and failure with retry', () => {
  const props = { children: createElement('table', null, createElement('caption', null, 'Saved records')) };
  const loading = render(view.FeedCollectionState, { ...props, loading: true, empty: true });
  assert.match(loading, /Loading transactions/); assert.doesNotMatch(loading, /<table|No transactions/);
  const error = render(view.FeedCollectionState, { ...props, error: 'Offline', empty: true, onRetry() {} });
  assert.match(error, /role="alert"/); assert.match(error, /Retry/); assert.doesNotMatch(error, /<table|No transactions/);
  assert.match(render(view.FeedCollectionState, { empty: true }), /No transactions/);
  const refreshing = render(view.FeedCollectionState, { ...props, refreshing: true });
  assert.match(refreshing, /Refreshing results/); assert.match(refreshing, /Saved records/);
});

test('import UI has no batch override, main-population success claim, or deletion capability', async () => {
  const text = await readFile(new URL('../src/pages/CompanyImports.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(text, /9478|9,478|f948a097|apiClient\.delete/);
  assert.match(text, /preview\.counts\.REJECTED > 0 \|\| preview\.conflicts > 0/, 'any rejected row stops the automatic import');
  // One action: no workflow step navigation and no permanent mapping wall.
  assert.match(text, /Upload & Analyze/);
  assert.doesNotMatch(text, /CompanyDataSteps|company-data-steps|Import steps/);
  assert.match(text, /\{reviewing && mapping && upload && <MappingReview/, 'mapping appears only on Review mapping');
  assert.match(text, /attention\?\.canReview && mapping && !reviewing/, 'Review mapping is offered only when automatic mapping cannot continue');
  assert.match(text, /selectUploaded\(source\);\s*navigate\('\/'/, 'a finished import becomes the active source and opens the Dashboard');
});
