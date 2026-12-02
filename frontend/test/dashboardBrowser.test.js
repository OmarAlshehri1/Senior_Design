import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromePath, launchFixtureBrowser } from './fixtures/cdpBrowser.js';

const SCREENSHOTS = process.env.PHASE6_SCREENSHOT;

test('local browser: dashboard intelligence, period races, refresh retention, roles, failure isolation and responsive layout', { skip: !existsSync(chromePath), timeout: 150000 }, async () => {
  const session = await launchFixtureBrowser({
    name: 'phase6-dashboard',
    adapter: fileURLToPath(new URL('./fixtures/notificationsApi.js', import.meta.url)),
    entry: '/test/fixtures/dashboardBrowser.jsx',
    routes: ['/'],
  });
  const { origin, cdp, evaluate, waitFor, settle, browserErrors, pause } = session;
  const text = () => evaluate('document.body.innerText');
  const calls = (path, period) => evaluate(`window.fixture.calls.filter(c => c.path === ${JSON.stringify(path)}${period ? ` && c.query?.period === ${JSON.stringify(period)}` : ''}).length`);
  const ready = "document.querySelector('.kpi-card') && !document.querySelector('.kpi-value .skeleton') && !document.querySelector('.dash-skeleton')";
  const clickText = (label) => evaluate(`(() => { const el = [...document.querySelectorAll('button,a')].find(node => node.textContent.trim() === ${JSON.stringify(label)}); if (!el || el.disabled) throw new Error('Unavailable: ' + ${JSON.stringify(label)}); el.click(); })()`);
  const kpi = (label) => evaluate(`[...document.querySelectorAll('.kpi-card')].find(card => card.querySelector('dt').textContent === ${JSON.stringify(label)})?.querySelector('.kpi-value').textContent`);
  try {
    // Headless pages are unfocused; emulate focus so real focus events fire.
    await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
    // Admin: authoritative values, one analytics request, story order.
    await cdp('Page.navigate', { url: `${origin}/` });
    await waitFor(ready);
    assert.equal(await kpi('Transactions'), '12,480');
    assert.equal(await kpi('Evaluated'), '12,410');
    assert.equal(await kpi('High risk'), '532');
    assert.equal(await kpi('Active alerts'), '46');
    assert.doesNotMatch(await text(), /Dataset Payments|simulation-enriched|Calculated \d/, 'no technical dataset copy on the EXPO Dashboard');
    assert.match(await text(), /18 high · 28 medium/);
    assert.equal(await evaluate("!!document.querySelector('.dash-insights')"), false);
    assert.equal(await evaluate("document.querySelectorAll('.dash-card-heading p').length"), 0);
    await pause(300);
    assert.equal(await calls('/analytics'), 1, 'no duplicate analytics request');
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.dash-card h2')].map(h => h.textContent)"),
      ['Risk distribution', 'Risk by transaction size', 'Needs attention', 'Recent transactions', 'Risk trend']);
    // No Audit outcomes / Top categories cards, no standalone secondary metric cards, no Dashboard live pill.
    assert.equal(await evaluate("document.querySelectorAll('.kpi-secondary, .kpi-mini, .area-activity, .area-categories, .page-header .live-status-chip').length"), 0);
    assert.doesNotMatch(await text(), /Audit outcomes|Top categories|Live updates|have no category/);
    // Medium / Low, average risk score and evaluation coverage live inside the Risk distribution card.
    assert.match(await evaluate("document.querySelector('.area-dist').innerText"),
      /High risk[\s\S]*Medium risk[\s\S]*Low risk[\s\S]*Average risk score[\s\S]*Evaluation coverage/);

    // Trend: runs are separate lines, the isolated day is a dot, nothing bridges gaps.
    assert.equal(await evaluate("document.querySelectorAll('.trend-line').length"), 2);
    assert.equal(await evaluate("document.querySelectorAll('.trend-dot.is-isolated').length"), 1);
    assert.match(await evaluate("document.querySelector('.dash-facts').innerText"), /11\s*of 30/);
    await evaluate("document.querySelector('.trend-chart-canvas').focus()");
    await waitFor("document.querySelector('.chart-tooltip')");
    const latest = await evaluate("document.querySelector('.chart-tooltip strong').textContent");
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
    await waitFor(`document.querySelector('.chart-tooltip strong').textContent !== ${JSON.stringify(latest)}`);
    assert.match(await evaluate("document.querySelector('.chart-tooltip').innerText"), /Average risk score[\s\S]*High \d+[\s\S]*Alerts created/);
    assert.doesNotMatch(await evaluate("document.querySelector('.chart-tooltip').innerText"), /average_risk_score|_transactions/);
    await evaluate('document.activeElement.blur()');
    const box = await evaluate("(() => { const r = document.querySelector('.trend-chart-canvas').getBoundingClientRect(); return { x: r.left + r.width - 30, y: r.top + r.height / 2 }; })()");
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
    await waitFor("document.querySelector('.chart-tooltip')");

    // Risk by size, coverage and attention come from returned values.
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.amount-band-label')].map(n => n.textContent)"),
      ['Under $1K', '$1K–5K', '$5K–10K', '$10K–50K', '$50K–100K', '$100K+']);
    assert.match(await evaluate("document.querySelector('.amount-bands-lead').innerText"), /\$100K\+/);
    assert.match(await evaluate("document.querySelector('.amount-bands').innerText"), /2 payments in other currencies not shown/);
    assert.match(await evaluate("document.querySelector('.area-dist .dist-coverage').innerText"), /None\s*234/);
    assert.match(await evaluate("document.querySelector('.attention').innerText"), /46[\s\S]*High risk\s*18[\s\S]*Medium risk\s*28/);

    // Period switching: a late 7-day response never replaces the newer 90-day selection.
    await evaluate("window.fixture.hold.add('analytics:7_DAYS')");
    await clickText('7 Days');
    await waitFor("window.fixture.calls.some(c => c.path === '/analytics' && c.query?.period === '7_DAYS')");
    await waitFor("document.querySelector('.area-trend.is-stale')");
    assert.match(await text(), /Daily average risk score/, 'previous chart stays visible while updating');
    await clickText('90 Days');
    await waitFor("document.querySelector('.dash-facts')?.innerText.includes('of 90') && !document.querySelector('.area-trend.is-stale')");
    await evaluate("window.fixture.release()");
    await pause(400);
    assert.match(await evaluate("document.querySelector('.dash-facts').innerText"), /of 90/);
    assert.equal(await evaluate("document.querySelector('.dash-period [aria-checked=true]').textContent"), '90 Days');
    assert.equal(await kpi('Transactions'), '12,480', 'period changes leave other sections untouched');

    // Background refresh keeps authoritative values visible.
    await evaluate("window.fixture.hold.add('/dashboard/summary'); window.fixture.emit()");
    await waitFor("document.querySelector('.area-dist .dash-card-progress')");
    assert.equal(await kpi('Transactions'), '12,480');
    assert.equal(await evaluate("!!document.querySelector('.kpi-value .skeleton')"), false);
    await evaluate("window.fixture.hold.clear(); window.fixture.release()");
    await waitFor("!document.querySelector('.dash-card-progress')");

    // Live transaction: the real POST is followed by an authoritative refresh.
    await clickText('Run live transaction');
    await waitFor("document.querySelector('[role=dialog] input[name=id]')");
    assert.equal(await evaluate("document.querySelector('[role=dialog] button[type=submit]').disabled"), true, 'an incomplete transaction cannot be submitted');
    assert.match(await evaluate("document.querySelector('.live-readiness').innerText"), /Vendor or vendor ID is required/);
    await evaluate("[...document.querySelectorAll('.live-example')].find(b => b.textContent.includes('Routine payment')).click()");
    await waitFor("!document.querySelector('[role=dialog] button[type=submit]').disabled");
    assert.equal(await evaluate("document.querySelector('[role=dialog] input[name=currency]').value"), 'USD', 'form follows the model currency');
    const before = await calls('/dashboard/summary');
    await clickText('Process transaction');
    await waitFor("document.querySelector('.live-result')");
    await waitFor(`window.fixture.calls.filter(c => c.path === '/dashboard/summary').length > ${before}`);
    await clickText('Close');
    await waitFor("[...document.querySelectorAll('.kpi-card')].some(card => card.innerText.includes('12,481'))");
    assert.equal(await evaluate("window.fixture.calls.filter(c => c.method === 'POST').length"), 1);

    // Responsive and accessibility at the requested widths.
    for (const width of [1920, 1440, 1024, 768, 430, 390]) {
      await cdp('Emulation.setDeviceMetricsOverride', { width, height: width < 768 ? 844 : 1000, deviceScaleFactor: 1, mobile: width < 768 });
      await settle(); await pause(260);
      const layout = await evaluate(`({ scroll: document.documentElement.scrollWidth, inner: innerWidth,
        cards: [...document.querySelectorAll('.dash-card, .kpi-card')].filter(el => el.getBoundingClientRect().right > innerWidth + 1).length,
        kpiColumns: getComputedStyle(document.querySelector('.kpi-grid')).gridTemplateColumns.split(' ').length,
        svg: (() => { const s = document.querySelector('.trend-chart svg').getBoundingClientRect(); const c = document.querySelector('.area-trend').getBoundingClientRect(); return s.right <= c.right + 1; })(),
        fontMin: Math.min(...[...document.querySelectorAll('.trend-chart text')].map(t => parseFloat(getComputedStyle(t).fontSize))) })`);
      assert.ok(layout.scroll <= layout.inner, `page overflow at ${width}: ${await evaluate("JSON.stringify([...document.querySelectorAll('body *')].filter(el => el.getBoundingClientRect().right > innerWidth + 1 && !el.closest('.table-wrap')).slice(0, 6).map(el => [el.tagName, String(el.className.baseVal ?? el.className).slice(0, 40), Math.round(el.getBoundingClientRect().right)]))")}`);
      assert.equal(layout.cards, 0, `card outside viewport at ${width}`);
      assert.equal(layout.kpiColumns, width >= 1024 ? 4 : 2, `KPI columns at ${width}`);
      assert.equal(layout.svg, true, `chart inside its card at ${width}`);
      assert.ok(layout.fontMin >= 11, `chart labels readable at ${width}`);
      if (width < 768) {
        const short = await evaluate("[...document.querySelectorAll('.dash-period button, .page-header-actions .btn, .dash-card .text-link, .rule-row, .category-row')].filter(el => el.checkVisibility() && el.getBoundingClientRect().height < 44).map(el => el.textContent.trim())");
        assert.deepEqual(short, [], `touch targets at ${width}`);
      }
      if (SCREENSHOTS) await evaluate("window.scrollTo(0,0); Promise.all(document.getAnimations().filter(a=>a.effect.getComputedTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})))");
      if (SCREENSHOTS) await writeFile(`${SCREENSHOTS}-admin-${width}.png`, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })).data, 'base64'));
    }
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await settle();
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.trend-line')).animationName"), 'none');
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.amount-band-bar')).animationName"), 'none');
    await cdp('Emulation.setEmulatedMedia', { features: [] });

    // A failed analytics request is local; the core Dashboard stays available.
    await cdp('Page.navigate', { url: `${origin}/?fail=/analytics` });
    await waitFor("document.querySelector('.kpi-card') && document.body.innerText.includes('Risk analytics unavailable')");
    assert.equal(await kpi('Transactions'), '12,480');
    assert.match(await text(), /Risk distribution[\s\S]*Needs attention[\s\S]*Recent transactions/);
    assert.doesNotMatch(await text(), /No control violations|0\.0%/, 'failure is not presented as zero');
    await evaluate("window.fixture.fail.clear()");
    await clickText('Retry');
    await waitFor("document.querySelector('.trend-chart')");

    // Current-data composition: no history, no outcomes, one category. No placeholder cards.
    await cdp('Page.navigate', { url: `${origin}/?quiet=1` });
    await waitFor(ready);
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.dash-card h2')].map(h=>h.textContent)"),
      ['Risk distribution', 'Risk by transaction size', 'Needs attention', 'Recent transactions']);
    assert.equal(await evaluate("document.querySelectorAll('.dash-period,.area-trend,.area-activity,.area-categories,.dash-insights').length"), 0);
    assert.match(await text(), /Evaluation coverage[\s\S]*Full[\s\S]*Partial[\s\S]*None/);
    assert.doesNotMatch(await text(), /No risk observations|Category breakdowns|No cases were closed|Where risk sits/);
    for (const width of [1920,1440,1024,768,430,390]) {
      await cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 });
      await settle(); await pause(100);
      assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true, `quiet dashboard at ${width}`);
      if(width>=1024) assert.ok(await evaluate("document.querySelector('.area-recent').getBoundingClientRect().top + scrollY < 1450"), `recent transactions within two desktop screens at ${width}`);
      if (SCREENSHOTS) await evaluate("window.scrollTo(0,0); Promise.all(document.getAnimations().filter(a=>a.effect.getComputedTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})))");
      if (SCREENSHOTS) await writeFile(`${SCREENSHOTS}-quiet-${width}.png`, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })).data,'base64'));
    }

    // Supervisor receives analytics under backend authorization.
    await cdp('Page.navigate', { url: `${origin}/?role=SUPERVISOR` });
    await waitFor(`${ready} && document.querySelector('.trend-chart')`);
    assert.equal(await calls('/analytics'), 1);
    assert.match(await text(), /Run live transaction/);

    // Auditor: assigned-work layout, never requests organization analytics.
    await cdp('Page.navigate', { url: `${origin}/?role=AUDITOR` });
    await waitFor(`${ready} && document.body.innerText.includes('Recent assigned transactions')`);
    await pause(400);
    assert.equal(await calls('/analytics'), 0, 'Auditor does not request analytics');
    const auditor = await text();
    assert.match(auditor, /Assigned audit overview/);
    assert.match(auditor, /Assigned transactions/);
    assert.match(auditor, /Your work/);
    assert.match(auditor, /2\s*active alerts in your queue/);
    assert.doesNotMatch(auditor, /Run live transaction|Risk trend|Risk by transaction size|Evaluation coverage|Audit outcomes|Dataset Payments/);
    assert.equal(await calls('/dashboard/amount-bands'), 0, 'Auditor never requests organization bands');
    assert.equal(await evaluate("!!document.querySelector('.area-categories')"), false, 'single-category card is omitted');
    for (const width of [1440, 768, 390]) {
      await cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 });
      await settle(); await pause(260);
      assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'), `auditor overflow at ${width}`);
      if (SCREENSHOTS) await evaluate("window.scrollTo(0,0); Promise.all(document.getAnimations().filter(a=>a.effect.getComputedTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})))");
      if (SCREENSHOTS) await writeFile(`${SCREENSHOTS}-auditor-${width}.png`, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })).data, 'base64'));
    }
    assert.deepEqual(browserErrors, []);
  } finally {
    await session.close();
  }
});
