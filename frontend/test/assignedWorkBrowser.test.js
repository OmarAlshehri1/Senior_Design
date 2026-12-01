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

test('local browser: assigned work, identity cache isolation, detail revocation, vendors and Analytics', { skip: !existsSync(chrome), timeout: 60000 }, async () => {
  const profile = await mkdtemp(join(tmpdir(), 'assigned-work-browser-'));
  let browser, vite, socket;
  try {
    vite = await createServer({ configFile: false, cacheDir: join(profile, 'vite-cache'), root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react(), {
      name: 'assigned-local-fixture', enforce: 'pre',
      resolveId(source) { if (source.endsWith('/apiClient.js') || source.endsWith('/services/realtimeService') || source.endsWith('/services/realtimeService.js')) return fileURLToPath(new URL('./fixtures/assignedWorkApi.js', import.meta.url)); },
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          if (!['/__assigned','/transactions','/transactions/work-1','/vendors','/vendors/v-1','/analytics','/','/cases','/alerts','/login'].includes(req.url?.split('?')[0])) return next();
          const html = await server.transformIndexHtml(req.url, '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/test/fixtures/assignedWorkBrowser.jsx"></script></body></html>');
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
        assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true, `${stage}: overflow at ${width}: ${await evaluate("JSON.stringify([...document.querySelectorAll('body *')].filter(el => el.getBoundingClientRect().right > innerWidth + 1).slice(0,12).map(el=>({tag:el.tagName,cls:el.className,width:el.getBoundingClientRect().width,right:el.getBoundingClientRect().right})))")}`);
        if (process.env.ASSIGNED_SCREENSHOT && [1440, 390].includes(width)) {
          const capture = await cdp('Page.captureScreenshot', { format: 'png' });
          await writeFile(`${process.env.ASSIGNED_SCREENSHOT}-${stage}-${width}.png`, Buffer.from(capture.data, 'base64'));
        }

      }
    };
    const navigate = (path) => evaluate(`(() => { history.pushState({}, '', ${JSON.stringify(path)}); dispatchEvent(new PopStateEvent('popstate')); })()`);
    const text = () => evaluate('document.body.innerText');
    await cdp('Page.navigate', { url: `${origin}/transactions` });
    await waitFor("document.querySelector('.transactions-table') && document.body.innerText.includes('ADMIN_PRIVATE_MARKER')");
    await evaluate("window.fixture.holdLists = true; window.fixture.change('AUDITOR','auditor-a')");
    await waitFor("document.body.innerText.includes('Transactions linked to your assigned audit work')");
    assert.doesNotMatch(await text(),/ADMIN_PRIVATE_MARKER|ADMIN_CATEGORY/);
    assert.equal(await evaluate("!!document.querySelector('a[href=\"/analytics\"]')"),false);
    await evaluate("window.fixture.holdLists = false; window.fixture.holds.splice(0).forEach(release=>release())");
    await waitFor("document.body.innerText.includes('ASSIGNED_auditor-a')");
    assert.match(await text(),/Showing 1–3 of 3 transactions/);
    await responsive('assigned transactions');
    // A cached list row must not satisfy Auditor detail. Keep the detail request pending.
    await evaluate('window.fixture.holdDetails = true');
    const prior=await evaluate("window.fixture.calls.filter(c=>c.path==='/transactions/work-1').length");
    await navigate('/transactions/work-1');
    await waitFor(`window.fixture.calls.filter(c=>c.path==='/transactions/work-1').length > ${prior}`);
    await waitFor("document.body.innerText.includes('Loading transaction…')");
    assert.doesNotMatch(await text(),/ASSIGNED_auditor-a|ADMIN_PRIVATE_MARKER/);
    await evaluate("window.fixture.holdDetails=false;window.fixture.holds.splice(0).forEach(release=>release())");
    await waitFor("document.body.innerText.includes('ASSIGNED_auditor-a')");
    await evaluate('window.fixture.assigned=false;window.fixture.emit()');
    await waitFor("document.body.innerText.includes('Transaction not found.')");
    assert.doesNotMatch(await text(),/ASSIGNED_auditor-a|ADMIN_PRIVATE_MARKER|exists but unauthorized/);
    await responsive('unavailable detail');
    await navigate('/transactions');
    await waitFor("document.body.innerText.includes('No assigned transactions')");
    await responsive('unassigned transactions');
    await evaluate('window.fixture.assigned=true');
    await click('Refresh transactions');
    await waitFor("document.body.innerText.includes('ASSIGNED_auditor-a')");
    await evaluate("window.fixture.holdLists=true;window.fixture.emit()");
    // A live refresh keeps the current rows visible (stale-while-revalidate) with a refresh indicator.
    await waitFor("document.querySelector('.transactions-page .panel-refresh-bar')");
    assert.match(await text(),/ASSIGNED_auditor-a/);
    await evaluate("window.fixture.change('AUDITOR','auditor-b');window.fixture.holdLists=false;window.fixture.holds.splice(0).forEach(release=>release())");
    await waitFor("document.body.innerText.includes('ASSIGNED_auditor-b')");
    assert.doesNotMatch(await text(),/ASSIGNED_auditor-a|ADMIN_PRIVATE_MARKER/);
    await navigate('/');
    await waitFor("document.body.innerText.includes('Assigned transactions')");
    assert.match(await text(),/Assigned audit overview/);
    await responsive('assigned dashboard');
    await evaluate('window.fixture.assigned=false;window.fixture.emit()');
    await waitFor("document.body.innerText.includes('No transactions currently assigned to you')");
    await navigate('/vendors');
    await waitFor("document.body.innerText.includes('Registry Supplier')");
    assert.match(await text(),/Assigned activity/);
    await responsive('vendor registry');
    await navigate('/vendors/v-1');
    await waitFor("document.body.innerText.includes('No assigned transactions for this vendor')");
    await responsive('vendor without assigned activity');
    await navigate('/analytics');
    await waitFor("document.body.innerText.includes('Access Denied')");
    assert.doesNotMatch(await text(),/Audit Coverage & Risk Trends/);
    for(const role of ['ADMIN','SUPERVISOR']) {
      await evaluate(`window.fixture.change(${JSON.stringify(role)},${JSON.stringify(role)})`);
      await navigate('/analytics');
      await waitFor("document.body.innerText.includes('Audit Coverage & Risk Trends')");
      // The route stays available to managers, but Analytics is no longer a primary navigation item.
      assert.equal(await evaluate("!!document.querySelector('a[href=\"/analytics\"]')"),false);
    }
    // Even a manager's backend 403 discards analytics and presents access denied.
    await navigate('/');await waitFor("document.body.innerText.includes('Dashboard')");
    await evaluate('window.fixture.analyticsDenied=true');await navigate('/analytics');
    await waitFor("document.body.innerText.includes('Access Denied')");
    assert.doesNotMatch(await text(),/Audit Coverage & Risk Trends/);
    await navigate('/vendors/v-1');
    await waitFor("document.body.innerText.includes('SUPERVISOR_MARKER')");
    await evaluate("window.fixture.holdVendors=true;window.fixture.change('AUDITOR','auditor-c')");
    await waitFor("!document.body.innerText.includes('SUPERVISOR_MARKER')");
    await evaluate("window.fixture.holdVendors=false;window.fixture.holds.splice(0).forEach(release=>release())");
    await waitFor("document.body.innerText.includes('No assigned transactions for this vendor')");
    await click('Sign out');
    await waitFor("location.pathname==='/login'");
    assert.doesNotMatch(await text(),/SUPERVISOR_MARKER|ADMIN_PRIVATE_MARKER|ASSIGNED_auditor/);
    assert.deepEqual(browserErrors,[]);
  } finally {
    socket?.close();
    if (browser && browser.exitCode === null) { const exited = new Promise((resolve) => browser.once('exit', resolve)); browser.kill(); await exited; }
    await vite?.close();
    await rm(profile, { recursive: true, force: true });
  }
});
