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

test('local browser: live creation, roles, pending response, errors, refresh, notifications and responsive modal', { skip: !existsSync(chrome), timeout: 60000 }, async () => {
  const profile = await mkdtemp(join(tmpdir(), 'phase2-browser-'));
  let browser, vite, socket;
  try {
    vite = await createServer({ configFile: false, cacheDir: join(profile, 'vite-cache'), root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react(), {
      name: 'live-local-fixture', enforce: 'pre',
      resolveId(source) { if (source.endsWith('/apiClient.js') || source.endsWith('/services/realtimeService') || source.endsWith('/services/realtimeService.js')) return fileURLToPath(new URL('./fixtures/liveTransactionApi.js', import.meta.url)); },
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          if (req.url?.split('?')[0] !== '/__phase2') return next();
          const html = await server.transformIndexHtml(req.url, '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/test/fixtures/liveTransactionBrowser.jsx"></script></body></html>');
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
      await evaluate(`(() => { const button = [...document.querySelectorAll('button,a')].find((el) => el.textContent.trim() === ${JSON.stringify(text)}); if (!button || button.disabled) throw new Error('Button unavailable: ' + ${JSON.stringify(text)}); button.click(); })()`);
    };
    const responsive = async (stage) => {
      await evaluate("Promise.all(document.getAnimations().filter(animation => animation.effect.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {})))");
      for (const width of [1440, 1024, 768, 430, 390]) {
        await cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 });
        await evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
        assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true, `${stage}: overflow at ${width}`);
        if (process.env.PHASE2_SCREENSHOT && ['editing', 'result'].includes(stage) && [1440, 390].includes(width)) {
          const capture = await cdp('Page.captureScreenshot', { format: 'png' });
          await writeFile(`${process.env.PHASE2_SCREENSHOT}-${stage}-${width}.png`, Buffer.from(capture.data, 'base64'));
        }
        if (width < 768) {
          const shortTargets = await evaluate(`[...document.querySelectorAll('[role=dialog] button,[role=dialog] select,[role=dialog] input,[role=dialog] a.btn')].filter(el => el.checkVisibility() && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().height < 44).map(el => el.textContent || el.type)`);
          assert.deepEqual(shortTargets, [], `${stage}: narrow touch targets`);
        }
      }
    };
    const setInput = (name, value) => evaluate(`(() => { const input = document.querySelector('input[name="${name}"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)}); input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const posts = () => evaluate("window.fixture.calls.filter(c => c.method === 'POST').length");
    const getCounts = () => evaluate("Object.fromEntries(['/transactions', '/dashboard/summary', '/alerts', '/notifications'].map(path => [path, window.fixture.calls.filter(c => c.path === path && c.method === 'GET').length]))");
    await cdp('Page.navigate', { url: `${origin}/__phase2?role=AUDITOR` });
    await waitFor("window.fixture && document.body.innerText.includes('Recent assigned transactions')");
    assert.equal(await evaluate("document.body.innerText.includes('Run live transaction')"), false);
    assert.equal(await posts(), 0);
    for (const role of ['SUPERVISOR', 'ADMIN']) {
      await cdp('Page.navigate', { url: `${origin}/__phase2?role=${role}` });
      await waitFor("document.body.innerText.includes('Run live transaction')");
      await click('Run live transaction');
      await waitFor("document.querySelector('[role=dialog] input[name=vendor_search]')");
      // The stored ID keeps live provenance; it is an advanced detail, not a primary field.
      assert.match(await evaluate("document.querySelector('input[name=id]').value"), /^EXPO-\d{8}-/);
      assert.equal(await evaluate("document.activeElement.name"), 'vendor_search');
      if (role === 'SUPERVISOR') await click('Close');
    }
    await responsive('editing');
    // EXPO form: four primary inputs; rule-specific details are collapsed under Advanced details.
    assert.equal(await evaluate("['vendor_search','amount','category','timestamp'].every(name => document.querySelector(`input[name=${name}]`)?.checkVisibility())"), true);
    assert.equal(await evaluate("document.querySelector('.live-advanced').open"), false);
    assert.equal(await evaluate("['vendor_id','invoice_number','created_by','approved_by','approver_role','approval_limit'].some(name => document.querySelector(`input[name=${name}]`).checkVisibility())"), false);
    // Missing inputs are explained before submission and nothing can be sent.
    assert.equal(await evaluate("document.querySelector('[role=dialog] button[type=submit]').disabled"), true);
    assert.match(await evaluate("document.querySelector('.live-readiness').innerText"), /to complete[\s\S]*Vendor or vendor ID is required/);
    assert.equal(await posts(), 0);
    // A preset fills a complete, valid transaction in one click; no request is sent.
    await evaluate("document.querySelector('.live-example').click()");
    await waitFor("document.querySelector('input[name=amount]').value === '2450.00'");
    assert.equal(await evaluate("['timestamp','vendor_id','invoice_number','category','amount','currency','created_by','approved_by','approver_role','approval_limit'].every(name => document.querySelector(`input[name=${name}]`).value.trim() !== '')"), true);
    assert.match(await evaluate("document.querySelector('.live-readiness').innerText"), /Ready[\s\S]*all five controls and the AI score/);
    assert.doesNotMatch(await evaluate("document.querySelector('.live-examples').innerText"), /guaranteed|high risk|medium risk/i);
    assert.equal(await posts(), 0);
    // A currency the model cannot score is caught before submission (the cause of "Risk: Not available").
    await evaluate("document.querySelector('.live-advanced').open = true");
    await setInput('currency', 'SAR');
    assert.match(await evaluate("document.querySelector('.live-readiness').innerText"), /scores USD payments only/);
    assert.equal(await evaluate("document.querySelector('[role=dialog] button[type=submit]').disabled"), true);
    await setInput('currency', 'USD');
    await setInput('id', 'ENTERED-ID'); await setInput('vendor_search', 'Entered');
    await waitFor("document.querySelector('select[aria-label=\"Select vendor\"] option[value=\"V-ENTERED\"]')");
    await evaluate(`(() => { const select = document.querySelector('select[aria-label="Select vendor"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, 'V-ENTERED'); select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await setInput('amount', '25.75');
    await setInput('category', 'Entered category'); await setInput('invoice_number', 'INPUT-INVOICE');
    await evaluate("window.fixture.hold = true");
    const countsBefore = await getCounts();
    await click('Process transaction');
    await waitFor("window.fixture.release && document.querySelector('.live-processing')");
    assert.equal(await evaluate("!!document.querySelector('.live-result')"), false);
    const posted = await evaluate("window.fixture.calls.find(c => c.method === 'POST')");
    assert.equal(posted.path, '/transactions');
    assert.equal(posted.body.id, 'ENTERED-ID'); assert.equal(posted.body.vendor_name, 'Entered supplier');
    assert.equal(posted.body.amount, 25.75); assert.equal(posted.body.currency, 'USD'); assert.equal(posted.body.invoice_number, 'INPUT-INVOICE');
    await responsive('processing');
    assert.equal(await posts(), 1);
    await evaluate('window.fixture.release()');
    await waitFor("document.querySelector('.live-result')");
    assert.match(await evaluate("document.querySelector('.live-result').innerText"), /Authoritative vendor/);
    assert.match(await evaluate("document.querySelector('.live-result').innerText"), /321.5 USD/);
    assert.match(await evaluate("document.querySelector('.live-result').innerText"), /87\/100/);
    assert.match(await evaluate("document.querySelector('.live-result').innerText"), /HIGH/);
    assert.match(await evaluate("document.querySelector('.live-result').innerText"), /Browser-measured request time/);
    assert.equal(await evaluate("document.activeElement.id"), 'live-transaction-heading');
    await responsive('result');
    // Creation refetches all real application collections even when the socket is unavailable.
    await waitFor(`Object.entries(${JSON.stringify(countsBefore)}).every(([path, count]) => window.fixture.calls.filter(c => c.path === path && c.method === 'GET').length > count)`);
    assert.equal(await evaluate("document.querySelector('.notification-count')?.textContent || '0'"), '0');
    assert.equal(await evaluate("document.body.innerText.includes('Authoritative review alert')"), false);
    await click('Run another transaction');
    const firstId = await evaluate("document.querySelector('input[name=id]').value");
    await click('Reset');
    assert.notEqual(await evaluate("document.querySelector('input[name=id]').value"), firstId);
    await evaluate("document.querySelector('.live-example').click()");
    await waitFor("!document.querySelector('[role=dialog] button[type=submit]').disabled");
    // Failed POSTs stay in the editable form and never retry themselves.
    for (const status of [409, 400, 422, 401, 403, 503]) {
      await evaluate(`window.fixture.hold = false; window.fixture.status = ${status}`);
      const count = await posts();
      await click('Process transaction');
      await waitFor("document.querySelector('.live-error')");
      assert.equal(await posts(), count + 1);
      assert.equal(await evaluate("!!document.querySelector('.live-result')"), false);
      if (status === 409) {
        const duplicateId = await evaluate("document.querySelector('input[name=id]').value");
        await click('Generate new ID');
        assert.notEqual(await evaluate("document.querySelector('input[name=id]').value"), duplicateId);
      }
    }
    await evaluate('window.fixture.status = 201; window.fixture.unscored = true');
    await click('Process transaction');
    await waitFor("document.querySelector('.live-result')");
    const unscored = await evaluate("document.querySelector('.live-result').innerText");
    assert.match(unscored, /AI score unavailable/); assert.match(unscored, /MODEL_UNAVAILABLE/);
    assert.match(unscored, /Unscored/); assert.doesNotMatch(unscored, /HIGH|\b0\/100/);
    await responsive('unscored result');
    await click('Close');
    await waitFor("document.querySelector('.recent-transactions-table')?.innerText.includes('ENTERED-ID')");
    // An invalidation payload is not trusted as an alert/notification record.
    await evaluate("window.fixture.emit({ type: 'alerts.changed', title: 'UNTRUSTED SOCKET ALERT', transaction_id: 'fake-id' })");
    assert.equal(await evaluate("document.body.innerText.includes('UNTRUSTED SOCKET ALERT')"), false);
    const notificationsBefore = await evaluate("window.fixture.calls.filter(c => c.path === '/notifications').length");
    await evaluate("window.fixture.publish = true; window.fixture.emit({ type: 'alerts.catch_up' })");
    await waitFor("document.querySelector('.notification-count')?.textContent === '1'");
    assert.equal(await evaluate(`window.fixture.calls.filter(c => c.path === '/notifications').length > ${notificationsBefore}`), true);
    await waitFor("document.body.innerText.includes('Authoritative review alert')");
    await evaluate("document.querySelector('[aria-label=\"Open notifications\"]').click()");
    await waitFor("document.body.innerText.includes('Authoritative notification')");
    assert.deepEqual(browserErrors, []);
    if (process.env.PHASE2_SCREENSHOT) {
      const capture = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
      await writeFile(process.env.PHASE2_SCREENSHOT, Buffer.from(capture.data, 'base64'));
    }
  } finally {
    socket?.close();
    if (browser && browser.exitCode === null) { const exited = new Promise((resolve) => browser.once('exit', resolve)); browser.kill(); await exited; }
    await vite?.close();
    await rm(profile, { recursive: true, force: true });
  }
});
