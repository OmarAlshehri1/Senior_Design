import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';

const chrome = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('local browser: one-step import, automatic mapping, review only when needed, source handoff and responsive layouts', { skip: !existsSync(chrome), timeout: 60000 }, async () => {
  const profile = await mkdtemp(join(tmpdir(), 'phase1-browser-'));
  let browser, vite, socket;
  try {
    vite = await createServer({ configFile: false, cacheDir: join(profile, 'vite-cache'), root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react(), {
      name: 'local-fixture', enforce: 'pre',
      resolveId(source) { if (source.endsWith('/services/apiClient.js')) return fileURLToPath(new URL('./fixtures/companyImportApi.js', import.meta.url)); },
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          if (req.url?.split('?')[0] !== '/__phase1' && req.url?.split('?')[0] !== '/feed-review') return next();
          const html = await server.transformIndexHtml(req.url, '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/test/fixtures/companyImportBrowser.jsx"></script></body></html>');
          res.setHeader('Content-Type', 'text/html'); res.end(html);
        });
      },
    }], server: { host: '127.0.0.1', port: 0, hmr: false, ws: false, watch: null } });
    await vite.listen();
    const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
    browser = spawn(chrome, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    const endpoint = await new Promise((resolve, reject) => {
      let output = '';
      const timeout = setTimeout(() => reject(new Error('Chrome startup timed out')), 10000);
      browser.stderr.on('data', (data) => { output += data; const match = output.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (match) { clearTimeout(timeout); resolve(match[1]); } });
      browser.on('error', reject);
    });
    const port = new URL(endpoint).port;
    const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }));
    let sequence = 0;
    const browserErrors = [];
    const pending = new Map();
    socket.addEventListener('message', (event) => { const message = JSON.parse(event.data); if (message.method === 'Runtime.exceptionThrown') browserErrors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text); if (pending.has(message.id)) { const { resolve, reject } = pending.get(message.id); pending.delete(message.id); if (message.error) reject(new Error(message.error.message)); else resolve(message.result); } });
    const cdp = (method, params = {}) => new Promise((resolve, reject) => { const id = ++sequence; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
    await cdp('Runtime.enable');
    const evaluate = async (expression) => {
      const result = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    };
    const waitFor = async (expression) => {
      const end = Date.now() + 15000;
      do { if (await evaluate(`Boolean(${expression})`)) return; await pause(40); } while (Date.now() < end);
      throw new Error(`Browser assertion timed out: ${expression}\n${await evaluate('document.body.innerText')}\n${browserErrors.join('\n')}`);
    };
    const click = async (text) => {
      await evaluate(`(() => { const button = [...document.querySelectorAll('button,a')].find((el) => (el.textContent.trim() === ${JSON.stringify(text)} || el.getAttribute('aria-label') === ${JSON.stringify(text)})); if (!button || button.disabled) throw new Error('Button unavailable: ' + ${JSON.stringify(text)}); button.click(); })()`);
    };
    const responsive = async (stage) => {
      for (const width of [1440, 1024, 768, 430, 390]) {
        await cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 });
        assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true, `${stage}: overflow at ${width}`);
        if (width < 768) {
          const shortTargets = await evaluate(`[...document.querySelectorAll('button,select,input,a.btn')].filter(el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().height < 44).map(el => el.textContent || el.type)`);
          assert.deepEqual(shortTargets, [], `${stage}: narrow touch targets`);
        }
      }
    };
    const setFile = (name, body = 'Reference,Date,Amount\nLOCAL-1,2026-11-30T10:00:00Z,123.40') => evaluate(`(() => { const input = document.querySelector('input[type=file]'); const data = new DataTransfer(); data.items.add(new File([${JSON.stringify(body)}], ${JSON.stringify(name)}, { type: 'text/csv' })); input.files = data.files; input.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    const text = () => evaluate('document.body.innerText');

    // FLOW A: choose file → Upload & Analyze → automatic mapping → processing → Dashboard with the upload active.
    await cdp('Page.navigate', { url: `${origin}/__phase1` });
    await waitFor("document.querySelector('input[type=file]')");
    // Simple first screen: no workflow steps, no mapping wall, one primary action.
    assert.doesNotMatch(await text(), /Import steps|Map source columns|Validate all rows|Confirm import/);
    assert.equal(await evaluate("document.querySelectorAll('.company-data-steps, nav[aria-label=\"Company data workflow\"]').length"), 0);
    assert.equal(await evaluate("document.querySelectorAll('select').length"), 1, 'only the company selector (two sources); no mapping selectors');
    assert.equal(await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent === 'Upload & Analyze').disabled"), true);
    await responsive('upload');
    await evaluate(`(() => { const select = document.querySelector('select'); select.value = 'company-b'; select.dispatchEvent(new Event('change', { bubbles: true })); window.fixture.delay = 150; })()`);
    await setFile('local.csv');
    await waitFor("document.body.innerText.includes('local.csv')");
    await click('Upload & Analyze');
    await waitFor("document.body.innerText.includes('Uploading file…')");
    await waitFor("document.body.innerText.includes('Analyzing transactions…')");
    assert.equal(await evaluate("document.querySelectorAll('.import-review, select[aria-label^=\"Source column\"]').length"), 0, 'no mapping shown when automatic mapping succeeds');
    const preview = await evaluate("window.fixture.calls.find(c => c.path.endsWith('/preview')).body");
    assert.equal(preview.source_id, 'company-b');
    assert.equal(preview.identity_column, 'Reference');
    assert.deepEqual(Object.fromEntries(Object.entries(preview.mapping.fields).map(([k, v]) => [k, v.path[0]])), { timestamp: 'Date', amount: 'Amount', currency: 'Currency', vendor_name: 'Vendor' });
    assert.deepEqual(preview.mapping.fields.timestamp.time, { precision: 'instant', format: 'iso8601' });
    assert.deepEqual(preview.mapping.supported_currencies, ['SAR']);
    assert.equal(await evaluate("window.fixture.calls.find(c => c.path.endsWith('/confirm')).body.profile_name"), null);
    await waitFor("document.body.innerText.includes('14 of 23')");
    await responsive('processing');
    await evaluate('window.fixture.pending = 0');
    await waitFor("location.pathname === '/' && document.querySelector('[data-active-source]')?.textContent === 'uploaded:company-b'");

    // FLOW B: unknown columns → Review mapping (only now) → a rejected row stops the import → corrected → Dashboard.
    await cdp('Page.navigate', { url: `${origin}/__phase1` });
    await waitFor("document.querySelector('input[type=file]')");
    await evaluate("window.fixture.columns = ['Ref No.', 'When', 'Value (net)']; window.fixture.pending = 9; window.fixture.rejected = true; window.fixture.delay = 0; window.fixture.calls.length = 0");
    await setFile('other.csv');
    await click('Upload & Analyze');
    await waitFor("document.body.innerText.includes('Column mapping needs your review')");
    assert.equal(await evaluate("window.fixture.calls.some(c => c.path.endsWith('/preview') || c.path.endsWith('/confirm'))"), false, 'nothing is validated or imported on a guess');
    await click('Review mapping');
    await waitFor("document.querySelector('.import-review select[required]')");
    await responsive('review mapping');
    await evaluate(`(() => { const pick = (selector, value) => { const el = document.querySelector(selector); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, value); el.dispatchEvent(new Event('change', { bubbles: true })); };
      pick('.import-review select[required]', 'Ref No.'); pick('select[aria-label="Source column for Amount"]', 'Value (net)'); pick('select[aria-label="Source column for Transaction date / time"]', 'When'); })()`);
    await click('Analyze with this mapping');
    await waitFor("document.body.innerText.includes('1 rows need a different mapping') && document.body.innerText.includes('Row 15')");
    assert.equal(await evaluate("window.fixture.calls.some(c => c.path.endsWith('/confirm'))"), false, 'a rejected row is never imported');
    await evaluate('window.fixture.rejected = false; window.fixture.pending = 0');
    await click('Analyze with this mapping');
    // The default (first) company after reload; the imported source becomes active.
    await waitFor("location.pathname === '/' && document.querySelector('[data-active-source]')?.textContent === 'uploaded:company-a'");
    assert.equal(await evaluate("window.fixture.calls.find(c => c.path.endsWith('/preview')).body.identity_column"), 'Ref No.');

    // Uploaded review views remain reachable directly (the step navigation was removed).
    await evaluate("window.fixture.columns = null");
    await cdp('Page.navigate', { url: `${origin}/feed-review?source_id=company-b` });
    await waitFor("document.querySelector('[aria-label=\"Feed transactions\"] table')");
    assert.equal(await evaluate("window.fixture.calls.filter(c => c.path === '/feed-review/transactions').every(c => c.query.source_id === 'company-b')"), true);
    assert.equal(await evaluate("document.querySelector('[title=\"AI score unavailable\"]')?.textContent"),'—');
    await responsive('feed review');
    await click('LOCAL-1');
    await waitFor("document.body.innerText.includes('MODEL_UNAVAILABLE')");
    await cdp('Page.navigate', { url: `${origin}/feed-review?source_id=company-b&view=exceptions` });
    await waitFor("document.querySelector('.feed-review-table button')");
    await evaluate("document.querySelector('.feed-review-table button').click()");
    await waitFor("document.body.innerText.includes('Save review')");
    await responsive('exception evidence');
    await cdp('Page.navigate', { url: `${origin}/feed-review?source_id=company-b&view=summary` });
    await waitFor("document.querySelector('[data-summary-count=transactions]')");
    await evaluate("document.querySelector('.feed-summary .report-full').open = true");
    assert.match(await text(), /Schedule truncated/);
    await responsive('summary');
    for (const [format, count] of [['HTML', 1], ['Excel', 2], ['PDF', 3]]) {
      await click(`Download ${format}`);
      await waitFor(`window.fixture.calls.filter(c => c.method === 'DOWNLOAD').length === ${count}`);
    }
    if (process.env.PHASE1_SCREENSHOT) {
      const capture = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
      await writeFile(process.env.PHASE1_SCREENSHOT, Buffer.from(capture.data, 'base64'));
    }
  } finally {
    socket?.close();
    if (browser && browser.exitCode === null) { const exited = new Promise((resolve) => browser.once('exit', resolve)); browser.kill(); await exited; }
    browser?.stderr?.destroy();
    await vite?.close();
    await rm(profile, { recursive: true, force: true });
  }
});
