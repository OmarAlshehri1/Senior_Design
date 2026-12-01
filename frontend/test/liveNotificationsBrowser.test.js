import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromePath, launchFixtureBrowser } from './fixtures/cdpBrowser.js';

const SCREENSHOTS = process.env.PHASE5_SCREENSHOT;

test('local browser: live notifications, baseline, toast, read state, identity isolation, alerts arrival and responsive shell', { skip: !existsSync(chromePath), timeout: 120000 }, async () => {
  const session = await launchFixtureBrowser({
    name: 'phase5-notifications',
    adapter: fileURLToPath(new URL('./fixtures/notificationsApi.js', import.meta.url)),
    entry: '/test/fixtures/notificationsBrowser.jsx',
    routes: ['/', '/alerts', /^\/transactions\/[^/]+$/, /^\/cases\/[^/]+$/],
  });
  const { origin, cdp, evaluate, waitFor, settle, navigate, browserErrors, pause } = session;
  try {
    const badge = () => evaluate("document.querySelector('.notification-count')?.textContent ?? null");
    const calls = (path, method = 'GET') => evaluate(`window.fixture.calls.filter(c => c.method === ${JSON.stringify(method)} && c.path === ${JSON.stringify(path)}).length`);
    const toasts = () => evaluate("document.querySelectorAll('.toast-live').length");
    const text = () => evaluate('document.body.innerText');
    const bell = "document.querySelector('[aria-label=\"Open notifications\"]')";
    const openPanel = async () => { if (!(await evaluate("!!document.getElementById('notification-center')"))) await evaluate(`${bell}.click()`); await waitFor("document.getElementById('notification-center')"); };
    const closePanel = async () => { await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))"); await waitFor("!document.getElementById('notification-center')"); };
    const itemFor = (id) => `[...document.querySelectorAll('#notification-center .notification-item')].find(li => li.textContent.includes(${JSON.stringify(id)}))`;
    const clickText = (label) => evaluate(`(() => { const el = [...document.querySelectorAll('button,a')].find(node => node.textContent.trim() === ${JSON.stringify(label)} || node.getAttribute('aria-label') === ${JSON.stringify(label)}); if (!el || el.disabled) throw new Error('Unavailable: ' + ${JSON.stringify(label)}); el.click(); })()`);
    const windowPasses = () => pause(950);

    await cdp('Page.navigate', { url: `${origin}/` });
    // Initial authoritative load establishes the baseline; existing unread never toast.
    await waitFor("document.querySelector('.notification-count')?.textContent === '2'");
    await pause(400);
    assert.equal(await toasts(), 0, 'initial load must not toast existing notifications');
    assert.equal(await evaluate(`${bell}.getAttribute('aria-describedby')`), 'notification-bell-description');
    assert.equal(await evaluate("document.getElementById('notification-bell-description').textContent"), '2 unread notifications');
    assert.equal(await evaluate('window.fixture.listenerCount()'), 1, 'one shared websocket subscription');

    // Connection state is shown only when known, and never claims Live while reconnecting.
    assert.equal(await evaluate("!!document.querySelector('.live-status-label')"), false);
    await evaluate("window.fixture.setRealtime('connected')");
    await waitFor("document.querySelector('.updated-time.is-live-live .live-status-label')?.textContent === 'Live'");
    await evaluate("window.fixture.setRealtime('reconnecting')");
    await waitFor("document.querySelector('.updated-time.is-live-pending .live-status-label')?.textContent === 'Reconnecting…'");
    assert.doesNotMatch(await evaluate("document.querySelector('.updated-time').textContent"), /^Live/);
    await evaluate("window.fixture.setRealtime('connected')");

    // A websocket payload is only an invalidation; refresh and reconnect never replay.
    let before = await calls('/notifications');
    await evaluate("window.fixture.emit({ type: 'alerts.changed', title: 'UNTRUSTED SOCKET ALERT', notification: { id: 'socket-note', title: 'UNTRUSTED SOCKET NOTE', readAt: null } })");
    await waitFor(`window.fixture.calls.filter(c => c.path === '/notifications').length > ${before}`);
    await windowPasses();
    before = await calls('/notifications');
    await evaluate("window.fixture.emit({ type: 'alerts.catch_up' })");
    await waitFor(`window.fixture.calls.filter(c => c.path === '/notifications').length > ${before}`);
    await windowPasses();
    assert.equal(await toasts(), 0, 'refresh and reconnect must not replay existing notifications');
    assert.doesNotMatch(await text(), /UNTRUSTED/);
    assert.equal(await badge(), '2');

    // Rapid invalidations coalesce: one immediate and one trailing refresh.
    before = await calls('/notifications');
    await evaluate("for (let i = 0; i < 6; i += 1) window.fixture.emit()");
    await windowPasses(); await windowPasses();
    const burst = (await calls('/notifications')) - before;
    assert.ok(burst >= 1 && burst <= 2, `burst of six invalidations produced ${burst} notification requests`);

    // A genuinely new authoritative HIGH risk-alert notification produces exactly one
    // prominent page-top warning (Phase 9) instead of a corner toast.
    const warnings = () => evaluate("document.querySelectorAll('.risk-warning').length");
    await evaluate("window.fixture.addAlert('alert-3'); window.fixture.add('admin', { id: 'n-new', type: 'HIGH_RISK_ALERT', priority: 'HIGH', title: 'High-risk alert created', message: 'A high-risk transaction requires priority review.', resourceType: 'ALERT', resourceId: 'alert-3' })");
    await evaluate('window.fixture.emit()');
    await waitFor("document.querySelector('.risk-warning') && document.querySelector('.notification-count')?.textContent === '3'");
    const warningText = await evaluate("document.querySelector('.risk-warning').innerText");
    assert.match(warningText, /High risk/i);
    assert.match(warningText, /High-risk alert created/);
    assert.match(warningText, /requires priority review/);
    assert.doesNotMatch(warningText, /fraud/i);
    assert.equal(await warnings(), 1);
    assert.equal(await toasts(), 0, 'the risk alert is announced once, by the warning');
    assert.equal(await evaluate("document.querySelector('.risk-warning').classList.contains('risk-warning-high')"), true);
    assert.equal(await evaluate("document.querySelector('.risk-warning [role=alert]')?.getAttribute('aria-live')"), 'assertive');
    assert.equal(await evaluate("!!document.querySelector('.notification-pulse')"), true, 'bell pulses once for a confirmed arrival');
    assert.equal(await calls('/notifications/n-new/read', 'PATCH'), 0, 'showing a warning never marks it read');
    await evaluate('window.fixture.emit()');
    await windowPasses();
    assert.equal(await warnings(), 1, 'a refresh does not add a second warning for the same record');
    await clickText('Dismiss warning (the alert stays open)');
    await waitFor("!document.querySelector('.risk-warning')");
    assert.equal(await calls('/notifications/n-new/read', 'PATCH'), 0, 'dismiss is visual only');
    assert.equal(await evaluate("window.fixture.calls.filter(c => c.method !== 'GET' && c.path.startsWith('/alerts')).length"), 0, 'dismiss never reviews the alert');
    await evaluate('window.fixture.emit()');
    await windowPasses();
    assert.equal(await warnings(), 0, 'a dismissed warning is not replayed');

    // Badge text is derived only from backend unread_count.
    await evaluate('window.fixture.unreadCount = 150; window.fixture.emit()');
    await waitFor("document.querySelector('.notification-count')?.textContent === '99+'");
    assert.equal(await evaluate("document.getElementById('notification-bell-description').textContent"), '150 unread notifications');
    await windowPasses();
    await evaluate('window.fixture.unreadCount = 7; window.fixture.emit()');
    await waitFor("document.querySelector('.notification-count')?.textContent === '7'");
    await windowPasses();
    await evaluate('window.fixture.unreadCount = null; window.fixture.emit()');
    await waitFor("document.querySelector('.notification-count')?.textContent === '3'");

    // Notification center: focus, priority text, safe navigation only for known types.
    await openPanel();
    assert.equal(await evaluate('document.activeElement.id'), 'notification-center-heading');
    assert.equal(await evaluate("document.querySelectorAll('#notification-center .notification-item').length"), 4);
    assert.match(await evaluate(`${itemFor('requires priority review')}.innerText`), /High risk/);
    assert.equal(await evaluate(`${itemFor('Account locked')}.querySelector('.notification-item-main').tagName`), 'DIV', 'unknown resource type is not navigable');
    assert.doesNotMatch(await evaluate("document.getElementById('notification-center').innerHTML"), /user-9|\/users\/|ACCOUNT\//);
    assert.equal(await evaluate(`${itemFor('Case assigned')}.querySelector('.notification-item-main').tagName`), 'BUTTON');
    assert.equal(await evaluate(`${itemFor('Case assigned')}.className.includes('is-read')`), true);

    // Explicit read: failure keeps unread styling and count; success comes from the backend.
    await evaluate('window.fixture.failRead = true');
    await clickText('Mark as read: Account locked');
    await waitFor("document.querySelector('#notification-center .notification-center-notice.is-error')");
    assert.equal(await calls('/notifications/n-account/read', 'PATCH'), 1);
    assert.equal(await evaluate(`${itemFor('Account locked')}.className.includes('is-unread')`), true);
    assert.equal(await badge(), '3');
    await evaluate('window.fixture.failRead = false');
    await clickText('Mark as read: Account locked');
    await waitFor(`${itemFor('Account locked')}.className.includes('is-read')`);
    assert.equal(await badge(), '2');
    assert.equal(await calls('/notifications/n-account/read', 'PATCH'), 2);

    // Escape closes the panel and returns focus to the bell.
    await closePanel();
    assert.equal(await evaluate(`document.activeElement === ${bell}`), true);

    // Opening an ALERT notification uses the existing Alerts queue, filtered on the server.
    await openPanel();
    await evaluate(`[...document.querySelectorAll('#notification-center .notification-item.is-unread')].find(li => li.textContent.includes('High-risk alert created')).querySelector('button.notification-item-main').click()`);
    await waitFor("location.pathname === '/alerts' && !location.search.includes('alert=')");
    await waitFor("window.fixture.calls.some(c => c.path === '/alerts' && c.query?.search === 'alert-3')");
    await waitFor("window.fixture.calls.some(c => c.method === 'PATCH' && c.path === '/notifications/n-new/read')");
    await waitFor("document.querySelector('tr.row-focused')");
    assert.equal(await badge(), '1');

    // Alerts page: a live refresh keeps rows visible, then highlights only the new row.
    await clickText('Clear filters');
    await waitFor("document.querySelectorAll('.alerts-table tbody tr').length === 3");
    await evaluate("window.fixture.holdAlerts = true; window.fixture.addAlert('alert-4', { severity: 'MEDIUM', risk_score: 58 }); window.fixture.emit()");
    await waitFor("document.querySelector('.panel-refresh-bar')");
    assert.equal(await evaluate("document.querySelectorAll('.alerts-table tbody tr').length"), 3, 'rows stay visible during a live refresh');
    await evaluate('window.fixture.holdAlerts = false; window.fixture.release()');
    await waitFor("document.querySelectorAll('.alerts-table tbody tr').length === 4 && document.querySelector('tr.row-arrived')");
    assert.equal(await evaluate("document.querySelectorAll('tr.row-arrived').length"), 1);
    assert.match(await evaluate("document.querySelector('tr.row-arrived').innerText"), /New/);
    assert.equal(await evaluate("document.querySelector('.alerts-table tbody tr') === document.querySelector('tr.row-arrived')"), true);
    assert.equal(await evaluate("document.querySelector('.live-status-chip.is-live')?.textContent.includes('Live updates')"), true);

    // Mark all: backend failure keeps the count; success clears it.
    await evaluate('window.fixture.failReadAll = true');
    await openPanel();
    await clickText('Mark all as read');
    await waitFor("document.querySelector('#notification-center .notification-center-notice.is-error')");
    assert.equal(await badge(), '1');
    await evaluate('window.fixture.failReadAll = false');
    await clickText('Mark all as read');
    await waitFor("!document.querySelector('.notification-count')");
    assert.equal(await calls('/notifications/read-all', 'POST'), 2);
    assert.match(await evaluate("document.querySelector('.notification-center-summary').textContent"), /No unread notifications/);
    await closePanel();

    // Responsive shell: first with the toast, then with the open notification center.
    await evaluate("window.fixture.add('admin', { id: 'n-assign', type: 'ALERT_ASSIGNED', title: 'Alert assigned', message: 'Alert alert-4 was assigned to you.', resourceType: 'ALERT', resourceId: 'alert-4' }); window.fixture.emit()");
    await waitFor("document.querySelector('.toast-live')");
    assert.match(await evaluate("document.querySelector('.toast-live').innerText"), /View alert/);
    await evaluate("document.querySelector('.toast-live-dismiss').focus()"); // focus pauses auto-dismiss
    const measure = () => evaluate(`(() => {
      const rect = (selector) => { const r = document.querySelector(selector)?.getBoundingClientRect(); return r && { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
      const topbar = document.querySelector('.topbar');
      return { scroll: document.documentElement.scrollWidth, inner: innerWidth, innerHeight, panel: rect('#notification-center'), toast: rect('.toast-live'), bell: rect('.notification-center-trigger'),
        badge: rect('.notification-count'), topbarOverflow: topbar.scrollWidth > topbar.clientWidth + 1, live: document.querySelector('.live-status-label')?.checkVisibility() ?? false };
    })()`);
    const viewports = async (stage, check) => {
      for (const width of [1920, 1440, 1024, 768, 430, 390]) {
        await cdp('Emulation.setDeviceMetricsOverride', { width, height: width < 768 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 768 });
        await settle(); await pause(260); // let the shell's sidebar transition finish
        const layout = await measure();
        assert.ok(layout.scroll <= layout.inner, `${stage}: page overflow at ${width}`);
        assert.equal(layout.topbarOverflow, false, `${stage}: topbar overflow at ${width}`);
        assert.equal(layout.live, true, `${stage}: live state has a visible text label at ${width}`);
        if (width < 1024) assert.ok(layout.bell.height >= 44 && layout.bell.width >= 44, `${stage}: bell touch target at ${width}`);
        if (layout.badge) assert.ok(layout.badge.right <= layout.inner, `${stage}: badge clipped at ${width}`);
        await check(layout, width);
        if (SCREENSHOTS) {
          const capture = await cdp('Page.captureScreenshot', { format: 'png' });
          await writeFile(`${SCREENSHOTS}-${stage}-${width}.png`, Buffer.from(capture.data, 'base64'));
        }
      }
      await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    };
    await viewports('toast', async (layout, width) => {
      assert.ok(layout.toast && layout.toast.left >= 0 && layout.toast.right <= layout.inner && layout.toast.bottom <= layout.innerHeight, `toast outside viewport at ${width}`);
      if (width < 768) {
        const short = await evaluate("[...document.querySelectorAll('.toast-live button')].filter(el => el.checkVisibility() && el.getBoundingClientRect().height < 44).map(el => el.getAttribute('aria-label') || el.textContent)");
        assert.deepEqual(short, [], `toast touch targets at ${width}`);
      }
    });
    await openPanel();
    assert.equal(await toasts(), 0, 'opening the center supersedes the toast');
    assert.equal(await calls('/notifications/n-assign/read', 'PATCH'), 0, 'dismissing the toast does not mark it read');
    assert.equal(await badge(), '1');
    await viewports('panel', async (layout, width) => {
      assert.ok(layout.panel.left >= 0 && layout.panel.right <= layout.inner && layout.panel.bottom <= layout.innerHeight, `panel outside viewport at ${width}: ${JSON.stringify(layout.panel)}`);
      if (width < 768) {
        const short = await evaluate("[...document.querySelectorAll('#notification-center button')].filter(el => el.checkVisibility() && el.getBoundingClientRect().height < 44 && !el.classList.contains('notification-item-main')).map(el => el.getAttribute('aria-label') || el.textContent)");
        assert.deepEqual(short, [], `panel touch targets at ${width}`);
      }
    });
    // Reconnecting stays readable on the narrowest screen without overflowing.
    await evaluate("window.fixture.setRealtime('reconnecting')");
    await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await settle(); await pause(260);
    const reconnecting = await measure();
    assert.equal(reconnecting.topbarOverflow, false, 'reconnecting topbar overflow at 390');
    assert.ok(reconnecting.scroll <= reconnecting.inner);
    assert.equal(reconnecting.live, true);
    if (SCREENSHOTS) await writeFile(`${SCREENSHOTS}-reconnecting-390.png`, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await evaluate("window.fixture.setRealtime('connected')");
    await closePanel();

    // Phase 2: a LOW server result creates no alert or notification, so nothing is fabricated.
    await navigate('/');
    await waitFor("[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Run live transaction')");
    await clickText('Run live transaction');
    await waitFor("document.querySelector('[role=dialog] input[name=id]')");
    before = await calls('/notifications');
    const badgeBeforeLow = await badge();
    await evaluate("document.querySelector('.live-example').click()");
    await waitFor("!document.querySelector('[role=dialog] button[type=submit]').disabled");
    await clickText('Process transaction');
    await waitFor("document.querySelector('.live-result')");
    assert.match(await evaluate("document.querySelector('.live-result').innerText"), /LOW/);
    await waitFor(`window.fixture.calls.filter(c => c.path === '/notifications').length > ${before}`);
    await windowPasses();
    assert.equal(await toasts(), 0, 'LOW transaction must not produce a toast');
    assert.equal(await badge(), badgeBeforeLow, 'LOW transaction must not change the unread count');
    await clickText('Close');

    // Identity switch: the previous identity's late response never populates the new one.
    await evaluate('window.fixture.holdNotifications = true; window.fixture.emit()');
    await waitFor("window.fixture.holds.length > 0");
    await evaluate("window.fixture.change('AUDITOR', 'auditor-a')");
    await waitFor("!document.querySelector('.topbar-sign-out[disabled]') && document.querySelector('.topbar-identity')?.textContent.includes('Local AUDITOR')");
    assert.equal(await badge(), null, 'no badge carried across identities');
    await evaluate('window.fixture.holdNotifications = false; window.fixture.release()');
    await waitFor("document.querySelector('.notification-count')?.textContent === '1'");
    await pause(400);
    assert.equal(await toasts(), 0, 'a new identity baseline does not toast existing records');
    await openPanel();
    const auditorPanel = await evaluate("document.getElementById('notification-center').innerText");
    assert.match(auditorPanel, /Alert assigned/);
    assert.doesNotMatch(auditorPanel, /Account locked|High-risk alert created|Case assigned/);

    // Auditor transaction notification relies on the authoritative detail endpoint (404 stays generic).
    await evaluate(`${itemFor('Alert assigned')}.querySelector('button.notification-item-main').click()`);
    await waitFor("location.pathname === '/transactions/tx-secret'");
    await waitFor("document.body.innerText.includes('Transaction not found.')");
    assert.doesNotMatch(await text(), /exists but|unauthorized/i);
    await waitFor("window.fixture.calls.some(c => c.method === 'PATCH' && c.path === '/notifications/n-auditor/read' && c.who === 'auditor-a')");

    // A failed load is an error, never an empty or zero state.
    await evaluate("window.fixture.failNotifications = true; window.fixture.change('SUPERVISOR', 'supervisor-a')");
    await waitFor("document.querySelector('.notification-status-mark')");
    assert.equal(await badge(), null);
    assert.match(await evaluate("document.getElementById('notification-bell-description').textContent"), /couldn’t be loaded/);
    await openPanel();
    await waitFor("document.getElementById('notification-center').innerText.includes('Notifications couldn’t be loaded.') || document.getElementById('notification-center').innerText.includes(\"Notifications couldn't be loaded.\")");
    assert.doesNotMatch(await evaluate("document.getElementById('notification-center').innerText"), /all caught up/);
    await evaluate('window.fixture.failNotifications = false');
    await clickText('Retry');
    await waitFor("document.getElementById('notification-center').innerText.includes('all caught up')");
    assert.equal(await evaluate("!!document.querySelector('.notification-status-mark')"), false);

    assert.deepEqual(browserErrors, []);
  } finally {
    await session.close();
  }
});
