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

test('local browser: AI Model evidence, runtime provenance, educational example, live CTA and responsive access', { skip: !existsSync(chrome), timeout: 60000 }, async () => {
  const profile = await mkdtemp(join(tmpdir(), 'model-evidence-browser-'));
  let browser, vite, socket;
  try {
    vite = await createServer({ configFile: false, cacheDir: join(profile, 'vite-cache'), root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react(), {
      name: 'model-local-fixture', enforce: 'pre',
      resolveId(source) { if (source.endsWith('/apiClient.js') || source.endsWith('/services/realtimeService') || source.endsWith('/services/realtimeService.js')) return fileURLToPath(new URL('./fixtures/assignedWorkApi.js', import.meta.url)); },
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          if (!['/ai-model','/__assigned','/transactions','/transactions/work-1','/vendors','/vendors/v-1','/analytics','/','/cases','/alerts','/login'].includes(req.url?.split('?')[0])) return next();
          const html = await server.transformIndexHtml(req.url, '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/test/fixtures/modelEvidenceBrowser.jsx"></script></body></html>');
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
      await evaluate(`(() => { const button = [...document.querySelectorAll('button,a,summary')].find((el) => el.textContent.trim() === ${JSON.stringify(text)}); if (!button || button.disabled) throw new Error('Button unavailable: ' + ${JSON.stringify(text)}); button.click(); })()`);
    };
    const responsive = async (stage) => {
      await evaluate("Promise.all(document.getAnimations().filter(animation => animation.effect.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {})))");
      for (const width of [1440, 1024, 768, 430, 390]) {
        await cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 });
        await evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
        assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true, `${stage}: overflow at ${width}: ${await evaluate("JSON.stringify([...document.querySelectorAll('body *')].filter(el => el.getBoundingClientRect().right > innerWidth + 1).slice(0,12).map(el=>({tag:el.tagName,cls:el.className,width:el.getBoundingClientRect().width,right:el.getBoundingClientRect().right})))")}`);
        if (process.env.AI_MODEL_SCREENSHOT && [1440, 390].includes(width)) {
          const capture = await cdp('Page.captureScreenshot', { format: 'png' });
          await writeFile(`${process.env.AI_MODEL_SCREENSHOT}-${stage}-${width}.png`, Buffer.from(capture.data, 'base64'));
        }

      }
    };
    const navigate = (path) => evaluate(`(() => { history.pushState({}, '', ${JSON.stringify(path)}); dispatchEvent(new PopStateEvent('popstate')); })()`);
    const text = () => evaluate('document.body.innerText');
    await cdp('Page.navigate', { url: `${origin}/ai-model` });
    await waitFor("document.querySelector('.model-active-strip .badge')?.textContent==='Ready'");
    assert.equal(await evaluate("document.querySelector('.model-all-details').open"),false);
    await responsive('simple-model');
    await click('View technical details');
    assert.match(await text(), /Repository evaluation evidence/i);
    assert.match(await text(), /90.74%/);
    assert.equal(await evaluate("document.querySelectorAll('.model-pipeline li').length"), 7);
    await responsive('retail-model');
    await evaluate("[...document.querySelectorAll('.model-technical summary')].find(el=>el.textContent.includes('Explore features')).click()");
    await responsive('technical-evidence');
    assert.match(await text(), /Hour and weekday/);
    assert.equal(await evaluate("[...document.querySelectorAll('.model-page button,.model-page a,.model-page input,.model-page summary')].filter(el=>el.checkVisibility()).every(el=>el.getBoundingClientRect().height>=44)"), true);
    // Native keyboard range interaction; no network request is triggered.
    const before = await evaluate("window.fixture.calls.filter(c=>c.path==='/system/dataset').length");
    await evaluate("document.querySelector('#example-rule').focus()");
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
    await waitFor("document.querySelector('output').textContent==='76.6'");
    assert.equal(await evaluate("window.fixture.calls.filter(c=>c.path==='/system/dataset').length"), before);
    assert.equal(await evaluate("document.activeElement.id==='example-rule' && getComputedStyle(document.activeElement).outlineStyle !== 'none'"), true);
    await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.model-pipeline li')).animationName"), 'none');
    await evaluate("window.fixture.model = {model_version:'payments-primary-no-calendar-1.0.0',model_status:'READY',ai_score_interpretation:'Rank relative to Fit payments'}");
    await navigate('/'); await waitFor("document.querySelector('h1')?.textContent==='Dashboard'");
    await navigate('/ai-model'); await waitFor("document.querySelector('.model-active-strip .badge')?.textContent==='Ready'"); await click('View technical details'); await waitFor("document.body.innerText.includes('199,092')");
    const runtime = await evaluate("document.querySelector('.model-runtime').innerText");
    assert.match(runtime, /49,614/); assert.doesNotMatch(runtime, /87.04%|90.74%|3.45%/);
    await responsive('payments-model');
    await click('Run a live transaction');
    await waitFor("location.pathname==='/' && document.querySelector('[role=dialog]')");
    assert.match(await text(), /Process transaction/);
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await waitFor("!document.querySelector('[role=dialog]')");
    await evaluate('window.fixture.modelFails=true');
    await navigate('/ai-model'); await waitFor("document.querySelector('.model-active-strip').innerText.includes('Status unavailable')");
    assert.doesNotMatch(await evaluate("document.querySelector('.model-runtime').innerText"), /Ready for inference|payments-primary/);
    await responsive('unavailable-model');
    await evaluate('window.fixture.modelFails=false;window.fixture.model={enabled:false}');
    await click('Refresh model status'); await waitFor("document.querySelector('.model-active-strip').innerText.includes('Status unavailable')");
    await evaluate("window.fixture.model={model_version:'1.0.0',model_status:'READY'}");
    await click('Refresh model status'); await waitFor("document.querySelector('.model-active-strip .badge')?.textContent==='Ready'");
    await evaluate("window.fixture.change('AUDITOR','auditor')");
    await waitFor("document.body.innerText.includes('Access Denied')");
    assert.equal(await evaluate("!!document.querySelector('a[href=\"/ai-model\"]')"), false);
    const reads = await evaluate("window.fixture.calls.filter(c=>c.path==='/system/dataset').length");
    await navigate('/ai-model'); await waitFor("document.body.innerText.includes('Access Denied')");
    assert.equal(await evaluate("window.fixture.calls.filter(c=>c.path==='/system/dataset').length"), reads);
    await evaluate("window.fixture.change('SUPERVISOR','supervisor')");
    await navigate('/ai-model'); await waitFor("document.querySelector('.model-active-strip .badge')?.textContent==='Ready'");
    assert.equal(await evaluate("!!document.querySelector('a[href=\"/ai-model\"]')"), true);
    assert.deepEqual(browserErrors, []);
  } finally {
    socket?.close();
    if (browser && browser.exitCode === null) { const exited = new Promise((resolve) => browser.once('exit', resolve)); browser.kill(); await exited; }
    await vite?.close();
    await rm(profile, { recursive: true, force: true });
  }
});
