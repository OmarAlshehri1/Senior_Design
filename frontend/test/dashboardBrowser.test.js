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
      ['Risk distribution', 'Audit progress', 'Needs attention', 'Recent transactions', 'Risk trend']);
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

    // Audit progress (organization), coverage and attention come from returned values.
    const stats = "[...document.querySelectorAll('.area-progress .progress-stat')].map(n => n.querySelector('dt').textContent + '=' + n.querySelector('dd').firstChild.textContent)";
    assert.deepEqual(await evaluate(stats), ['Needs review=3,544', 'In review=63', 'Reviewed=1', 'Overdue=0']);
    assert.match(await evaluate("document.querySelector('.area-progress').innerText"), /unassigned alerts[\s\S]*assigned alerts[\s\S]*cases/);
    // Cases as a horizontal bar chart sized by share of the 9 cases (Open amber, In progress blue, Closed green).
    const caseBars = "[...document.querySelectorAll('.area-progress .case-bars-list li')].map(li => li.querySelector('.case-bar-label').textContent + '=' + li.querySelector('.case-bar-count').textContent + '@' + li.querySelector('.case-bar-track > span').style.width)";
    assert.deepEqual(await evaluate(caseBars), ['Open=2@22.2222%', 'In progress=5@55.5556%', 'Closed=2@22.2222%']);
    assert.equal(await evaluate("document.querySelector('.area-progress .case-bars-total').textContent"), '9 total');
    const colorCheck = "(() => { const probe = document.createElement('i'); document.body.append(probe); const out = [['open', '--color-medium-chart'], ['progress', '--color-primary'], ['closed', '--color-low-chart']].map(([key, token]) => { probe.style.background = `var(${token})`; return getComputedStyle(document.querySelector(`.case-bars-list .is-${key} .case-bar-track > span`)).backgroundColor === getComputedStyle(probe).backgroundColor; }); probe.remove(); return out; })()";
    assert.deepEqual(await evaluate(colorCheck), [true, true, true], 'Open amber, In progress blue, Closed green');
    assert.equal(await evaluate("document.querySelectorAll('.area-progress .progress-cases li[class*=is-escalated], .area-progress .progress-cases-none').length"), 0, 'badges replaced by bars');
    assert.match(await evaluate("document.querySelector('.area-progress .progress-stack').getAttribute('aria-label')"), /Needs review 3,544; In review 63; Reviewed 1/);
    assert.equal(await evaluate("document.querySelectorAll('.area-progress .progress-stack > span').length"), 3);
    assert.equal(await evaluate("document.querySelector('.progress-pipeline-caption').textContent"), 'Alert reviews1 of 3,608 reviewed');
    assert.equal(await evaluate("document.querySelector('.area-progress .text-link').getAttribute('href')"), '/cases');
    assert.equal(await evaluate("document.querySelectorAll('.area-progress p:not(.dash-refresh-notice)').length"), 0, 'no explanatory paragraphs');
    assert.doesNotMatch(await text(), /Risk by transaction size|currencies are never combined|elevated/);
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
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.progress-stack > span')).animationName"), 'none');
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
      ['Risk distribution', 'Audit progress', 'Needs attention', 'Recent transactions']);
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
    // Team progress: only Khalid's team, one row per member with work, most remaining first.
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.dash-card h2')].map(h => h.textContent)"),
      ['Risk distribution', 'Team progress', 'Needs attention', 'Recent transactions', 'Risk trend']);
    assert.equal(await evaluate("document.querySelector('.area-progress .dash-card-heading p').textContent"), 'Procurement Audit');
    assert.deepEqual(await evaluate(stats), ['Assigned=20', 'Reviewed=0', 'Remaining=20', 'Overdue=0']);
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.progress-members li')].map(li => li.querySelector('.progress-member-name').textContent + ' ' + li.querySelector('.progress-member-count').innerText.replace(/\\s+/g, ' '))"),
      ['Faisal Alotaibi 0/7 7 left', 'Saad Alghamdi 0/5 5 left', 'Nawaf Alzahrani 0/4 4 left', 'Khalid Alqahtani 0/2 2 left', 'Turki Alsubaie 0/2 2 left']);
    assert.match(await evaluate("document.querySelector('.progress-members li').querySelector('[role=img]').getAttribute('aria-label')"), /Faisal Alotaibi: 0 of 7 alerts reviewed, 7 remaining/);
    assert.match(await evaluate("document.querySelector('.area-progress .progress-cases').innerText"), /Team cases[\s\S]*Open\s*1[\s\S]*Investigating\s*0[\s\S]*Escalated\s*1[\s\S]*Resolution requested\s*1[\s\S]*Closed\s*1/i);
    assert.equal(await evaluate("document.querySelector('.area-progress .text-link').getAttribute('href')"), '/team-activity');
    assert.doesNotMatch(await evaluate("document.querySelector('.area-progress').innerText"), /Rakan|Hamad|Ziyad|Lama|Nasser|Vendor Compliance|Treasury|Needs review|unassigned/, 'no other team and no organization totals');
    for (const width of [1440, 1024, 768, 390]) {
      await cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 });
      await settle(); await pause(200);
      assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'), `supervisor overflow at ${width}`);
      assert.ok(await evaluate("[...document.querySelectorAll('.area-progress .progress-member-name, .area-progress .progress-member-count')].every(n => n.getBoundingClientRect().right <= document.querySelector('.area-progress').getBoundingClientRect().right + 0.5)"), `member rows fit at ${width}`);
      if (width >= 1200) assert.ok(await evaluate("Math.abs(document.querySelector('.area-progress').getBoundingClientRect().top - document.querySelector('.area-dist').getBoundingClientRect().top) < 1"), 'progress sits beside Risk distribution');
      if (SCREENSHOTS) await evaluate("window.scrollTo(0,0); Promise.all(document.getAnimations().filter(a=>a.effect.getComputedTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})))");
      if (SCREENSHOTS) await writeFile(`${SCREENSHOTS}-supervisor-${width}.png`, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })).data, 'base64'));
    }
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });

    // A Supervisor with a smaller team sees only that team.
    await cdp('Page.navigate', { url: `${origin}/?role=SUPERVISOR&progress=reem` });
    await waitFor(`${ready} && document.querySelector('.progress-members')`);
    assert.equal(await evaluate("document.querySelector('.area-progress .dash-card-heading p').textContent"), 'Treasury & Disbursements');
    assert.deepEqual(await evaluate(stats), ['Assigned=6', 'Reviewed=0', 'Remaining=6', 'Overdue=0']);
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.progress-member-name')].map(n => n.textContent)"), ['Lama Alharthi', 'Nasser Albalawi', 'Reem Alzahrani']);
    assert.match(await evaluate("document.querySelector('.area-progress .progress-cases').innerText"), /Team cases\s*None/i);
    assert.doesNotMatch(await evaluate("document.querySelector('.area-progress').innerText"), /Faisal|Saad|Nawaf|Turki|Procurement/);
    if (SCREENSHOTS) await writeFile(`${SCREENSHOTS}-supervisor-small-1440.png`, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })).data, 'base64'));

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
    // My progress: only Faisal's own assigned alerts and cases.
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.dash-card h2')].map(h => h.textContent)"),
      ['Risk distribution', 'My progress', 'Needs attention', 'Recent assigned transactions', 'Your work']);
    assert.deepEqual(await evaluate(stats), ['Assigned=7', 'Reviewed=0', 'Remaining=7', 'Overdue=0']);
    assert.equal(await evaluate("document.querySelector('.progress-own-count').textContent"), '0 / 7');
    assert.equal(await evaluate("document.querySelector('.progress-own-track').getAttribute('aria-valuetext')"), '0 of 7');
    assert.deepEqual(await evaluate(caseBars), ['Open=1@100%', 'In progress=0@0%', 'Closed=0@0%']);
    assert.equal(await evaluate("document.querySelector('.area-progress .case-bars-total').textContent"), '1 total');
    assert.match(await evaluate("document.querySelector('.area-progress .case-bars').innerText"), /My cases/i);
    assert.equal(await evaluate("document.querySelector('.area-progress .text-link').textContent"), 'View my cases');
    assert.equal(await evaluate("document.querySelector('.area-progress .text-link').getAttribute('href')"), '/cases');
    assert.equal(await evaluate("document.querySelectorAll('.area-progress .progress-members, .area-progress .progress-stack').length"), 0, 'no team or organization view');
    assert.doesNotMatch(await evaluate("document.querySelector('.area-progress').innerText"), /Saad|Nawaf|Turki|Khalid|Team cases|Needs review/i);
    assert.equal(await evaluate("!!document.querySelector('.area-categories')"), false, 'single-category card is omitted');
    for (const width of [1440, 1024, 768, 390]) {
      await cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 });
      await settle(); await pause(260);
      assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'), `auditor overflow at ${width}`);
      assert.ok(await evaluate("[...document.querySelectorAll('.area-progress .progress-stat')].every(n => n.scrollWidth <= n.clientWidth + 1)"), `auditor counts fit at ${width}`);
      if (width >= 768) assert.ok(await evaluate("Math.abs(document.querySelector('.area-progress').getBoundingClientRect().top - document.querySelector('.area-dist').getBoundingClientRect().top) < 1"), `My progress beside Risk distribution at ${width}`);
      if (SCREENSHOTS) await evaluate("window.scrollTo(0,0); Promise.all(document.getAnimations().filter(a=>a.effect.getComputedTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})))");
      if (SCREENSHOTS) await writeFile(`${SCREENSHOTS}-auditor-${width}.png`, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })).data, 'base64'));
    }
    // An Auditor with a smaller workload: own counts only.
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await cdp('Page.navigate', { url: `${origin}/?role=AUDITOR&progress=turki` });
    await waitFor(`${ready} && document.querySelector('.progress-own')`);
    assert.deepEqual(await evaluate(stats), ['Assigned=2', 'Reviewed=0', 'Remaining=2', 'Overdue=0']);
    assert.equal(await evaluate("document.querySelector('.progress-own-count').textContent"), '0 / 2');
    assert.deepEqual(await evaluate(caseBars), ['Open=0@0%', 'In progress=0@0%', 'Closed=1@100%']);
    if (SCREENSHOTS) await writeFile(`${SCREENSHOTS}-auditor-small-1440.png`, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })).data, 'base64'));
    // EXPO demonstration reviews are labelled in the existing hint text; layout does not move.
    const hints = "[...document.querySelectorAll('.area-progress .progress-stat')].map(n => n.querySelector('dt').textContent + '=' + n.querySelector('dd').innerText.replace(/\\s+/g, ' '))";
    const shapeOf = "JSON.stringify([...document.querySelectorAll('.area-progress, .area-dist')].map(n => Math.round(n.getBoundingClientRect().height)))";
    for (const [role, plain, demo, expected] of [
      ['ADMIN', 'admin', 'admin_demo', ['Needs review=2,337 unassigned alerts', 'In review=93 assigned alerts', 'Reviewed=1,174 incl. 1,148 demo', 'Overdue=0 cases']],
      ['SUPERVISOR', 'khalid', 'khalid_demo', ['Assigned=427 alerts', 'Reviewed=400 incl. 392 demo', 'Remaining=27 alerts', 'Overdue=0 cases']],
      ['AUDITOR', 'faisal', 'faisal_demo', ['Assigned=107 alerts', 'Reviewed=98 incl. 96 demo', 'Remaining=9 alerts', 'Overdue=0 cases']],
    ]) {
      await cdp('Page.navigate', { url: `${origin}/?role=${role}&progress=${plain}` });
      await waitFor(`${ready} && document.querySelector('.progress-stat')`);
      await pause(150);
      const plainShape = await evaluate(shapeOf);
      assert.doesNotMatch(await evaluate("document.querySelector('.area-progress').innerText"), /demo/i, `${plain}: no label without demonstration data`);
      await cdp('Page.navigate', { url: `${origin}/?role=${role}&progress=${demo}` });
      await waitFor(`${ready} && document.querySelector('.progress-stat')`);
      await pause(150);
      assert.deepEqual(await evaluate(hints), expected);
      assert.equal(await evaluate(shapeOf), plainShape, `${demo}: card dimensions unchanged`);
      if (role === 'ADMIN') assert.equal(await evaluate("document.querySelector('.progress-pipeline-caption b').textContent"), '1,174 of 3,604 reviewed (1,148 demo)');
      if (role === 'SUPERVISOR') {
        assert.equal(await evaluate("document.querySelector('.progress-members li').title"), '96 of 98 reviewed are EXPO demonstration reviews');
        assert.match(await evaluate("document.querySelector('.progress-members li [role=img]').getAttribute('aria-label')"), /Faisal Alotaibi: 98 of 107 alerts reviewed, 9 remaining, including 96 demonstration reviews/);
      }
      if (role === 'AUDITOR') assert.equal(await evaluate("document.querySelector('.progress-own-count').textContent"), '98 / 107');
      if (SCREENSHOTS) await writeFile(`${SCREENSHOTS}-${demo}-1440.png`, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })).data, 'base64'));
    }
    // The removed card's endpoint is never requested by any role.
    assert.equal(await calls('/dashboard/amount-bands'), 0, 'Risk by transaction size is no longer requested');
    assert.deepEqual(browserErrors, []);
  } finally {
    await session.close();
  }
});
