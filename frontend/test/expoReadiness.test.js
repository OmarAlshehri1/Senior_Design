import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { getNavigationState } from '../src/auth/navigationConfig.js';
import { ROLE_KEYS } from '../src/auth/roles.js';
import { INITIAL_RESOURCE, resourceReducer } from '../src/dashboard/useAuthoritativeResource.js';

let vite;
before(async () => {
  vite = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } });
});
after(async () => { await vite?.close(); });
const read = (file) => readFile(new URL(`../src/${file}`, import.meta.url), 'utf8');
async function sources(directory) {
  const entries = await readdir(new URL(`../src/${directory}/`, import.meta.url), { withFileTypes: true });
  const files = await Promise.all(entries.map((entry) => (entry.isDirectory() ? sources(`${directory}/${entry.name}`)
    : /\.(jsx?|css)$/.test(entry.name) ? read(`${directory}/${entry.name}`).then((content) => [[`${directory}/${entry.name}`, content]]) : [])));
  return files.flat();
}

test('the first screen stays eager while other routes are split into their own chunks', async () => {
  const app = await read('App.jsx');
  assert.match(app, /^import Dashboard from '\.\/pages\/Dashboard';$/m);
  assert.match(app, /^import Login from '\.\/pages\/Login';$/m);
  for (const page of ['Reports', 'Alerts', 'Transactions', 'TransactionDetail', 'CompanyImports', 'FeedReview', 'AIModel', 'Cases', 'UserManagement']) {
    assert.match(app, new RegExp(`const ${page} = lazy\\(\\(\\) => import\\(`), page);
  }
  assert.match(app, /<Suspense fallback={<PageFallback \/>}>/);
});

test('company data is one Import Transactions entry and items no longer share icons', () => {
  for (const role of [ROLE_KEYS.ADMIN, ROLE_KEYS.SUPERVISOR, ROLE_KEYS.AUDITOR]) {
    const groups = getNavigationState(role);
    const data = groups.find((group) => group.label === 'Company data');
    // Uploaded files are chosen in Settings → Data Source, not a second navigation product.
    assert.deepEqual(data.links.map((link) => link.label), ['Import Transactions'], role);
    assert.ok(groups.flatMap((group) => group.links).every((link) => !['/feed-review', '/analytics'].includes(link.to)), role);
    const icons = groups.flatMap((group) => group.links).filter((link) => ['/ai-model', '/analytics', '/imports', '/feed-review', '/transactions'].includes(link.to)).map((link) => link.icon);
    assert.equal(new Set(icons).size, icons.length, `distinct icons for ${role}`);
    assert.ok(groups.find((group) => group.label === 'Monitoring').links.every((link) => !['/imports', '/feed-review'].includes(link.to)));
  }
});

test('user-facing source has no development leakage or raw locale timestamps', async () => {
  const files = (await Promise.all(['pages', 'components', 'dashboard', 'reports'].map(sources))).flat().filter(([name]) => name.endsWith('.jsx'));
  for (const [name, content] of files) {
    assert.doesNotMatch(content, />[^<{]*\b(TODO|Coming soon|Lorem ipsum|Mock data|Debug)\b/i, name);
    assert.doesNotMatch(content, /toLocaleString\(\)\}|new Date\([^)]*\)\.toLocaleString\(\)/, `${name} uses a raw locale timestamp`);
  }
});

test('phones get 44px controls from the shared token and Login', async () => {
  const css = await read('styles/components.css');
  assert.match(css, /@media \(max-width: 767px\) \{\s*\.page-content \{ --control-height: 44px; --control-height-sm: 44px; \}/);
  assert.match(css, /\.page-content \.segment \{ height: 44px; \}/);
  assert.match(await read('pages/Login.css'), /\.auth-field input \{ min-height: 44px; \}/);
});

test('Analytics page uses the shared intelligence cards, and a backend 403 always becomes Access Denied', async () => {
  const { default: Analytics } = await vite.ssrLoadModule('/src/components/AuditAnalytics.jsx');
  const { default: AuthorizationContext } = await vite.ssrLoadModule('/src/auth/authorizationStore.js');
  const render = (role) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(AuthorizationContext.Provider, { value: { effectiveRole: role } }, createElement(Analytics))));
  const admin = render('ADMIN');
  assert.match(admin, /Audit Coverage &amp; Risk Trends/);
  assert.match(admin, /role="radiogroup"/);
  assert.match(admin, /Loading risk trend/);
  assert.doesNotMatch(admin.replace(/<[^>]+>/g, ' '), /\b0%|No control violations/, 'loading is never shown as zero');
  assert.match(render('AUDITOR'), /Access Denied/);
  const denied = resourceReducer(resourceReducer(INITIAL_RESOURCE, { type: 'success', data: { v: 1 }, key: '30_DAYS' }), { type: 'failure', error: 'Forbidden', status: 403, key: '30_DAYS' });
  assert.equal(denied.errorStatus, 403, 'a refresh denial is visible to the page even when data was loaded');
  const source = await read('components/AuditAnalytics.jsx');
  assert.match(source, /if \(analytics\.errorStatus === 403\) return <Forbidden \/>;/);
});
