import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { launchFixtureBrowser, chromePath } from './fixtures/cdpBrowser.js';
import { resolvePreviewRouteAccess } from '../src/auth/routeAccess.js';

test('browser visual audit: authorized major pages for three roles and both workspaces', { skip: !existsSync(chromePath), timeout: 180000 }, async () => {
  const out = process.env.REPORT_VISUAL_DIRECTORY;
  if (out) await mkdir(out, { recursive: true });
  const pages = [['dashboard','/'],['transactions','/transactions'],['alerts','/alerts'],['cases','/cases'],['team','/team-activity'],['reports','/reports'],['rules','/audit-rules'],['model','/ai-model'],['import','/imports'],['settings','/settings'],['profile','/profile'],['vendors','/vendors'],['users','/users'],['audit-log','/audit-log']];
  const s = await launchFixtureBrowser({ name:'report-visual-audit', adapter:fileURLToPath(new URL('./fixtures/notificationsApi.js',import.meta.url)), entry:'/test/fixtures/finalPolishBrowser.jsx', routes:pages.map(([,p])=>p) });
  const captures=[];
  try {
    await s.cdp('Page.navigate',{url:s.origin});await s.waitFor('window.fixture && document.querySelector(".kpi-card")');
    for (const [who,role] of [['admin','ADMIN'],['sup','SUPERVISOR'],['ali','AUDITOR']]) {
      await s.navigate('/');await s.settle();await s.evaluate(`window.fixture.change(${JSON.stringify(who)})`);
      await s.waitFor(`document.querySelector('.topbar-identity')?.textContent.includes(${JSON.stringify({admin:'Local Admin',sup:'Sara Supervisor',ali:'Ali Auditor'}[who])})`);
      for (const source of ['connected','uploaded']) {
        if (resolvePreviewRouteAccess('/settings',role)==='ALLOWED') {
          await s.navigate('/settings');await s.waitFor('document.querySelector("#data-source")');
        }
        if (source==='uploaded' && resolvePreviewRouteAccess('/settings',role)==='ALLOWED') {
          await s.waitFor("[...document.querySelectorAll('#data-source button')].some(b=>b.textContent.trim()==='Use uploaded data')");
          await s.evaluate("[...document.querySelectorAll('#data-source button')].find(b=>b.textContent.trim()==='Use uploaded data').click()");
          await s.waitFor("document.querySelector('.data-source-message')?.textContent.includes('acme-upload-2026')");
        } else if (source==='uploaded') {
          // These roles cannot open Settings. Exercise the supported stored
          // workspace preference; source authorization still comes from API.
          await s.navigate('/');await s.settle();
          await s.evaluate(`sessionStorage.setItem('audit-workspace:${who}',JSON.stringify({kind:'uploaded',sourceId:'acme-upload-2026'}));window.fixture.change('bea')`);
          await s.waitFor("document.querySelector('.topbar-identity')?.textContent.includes('Bea Auditor')");
          await s.evaluate(`window.fixture.change(${JSON.stringify(who)})`);
          await s.waitFor(`document.querySelector('.topbar-identity')?.textContent.includes(${JSON.stringify({sup:'Sara Supervisor',ali:'Ali Auditor'}[who])})`);
        }
        for (const [name,path] of pages) {
          if (resolvePreviewRouteAccess(path,role)!=='ALLOWED') continue;
          await s.navigate(path);await s.settle();await s.pause(200);
          await s.waitFor('document.querySelector("main h1,main h2") && !document.querySelector("main .route-loading")');
          for (const width of [1440,390]) {
            await s.cdp('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width<768});await s.settle();await s.pause(150);
            await s.evaluate("window.scrollTo({top:0,left:0,behavior:'instant'})");
            const layout=await s.evaluate('({width:document.documentElement.scrollWidth,text:document.querySelector("main").innerText})');
            assert(layout.width<=width,`${role}/${source}/${name} overflows at ${width}: ${layout.width}`);
            assert(!layout.text.includes('Access denied'),`${role}/${source}/${name} unexpected denial`);
            const filename=`${who}-${source}-${name}-${width}.png`;
            if(out)await writeFile(`${out}/${filename}`,Buffer.from((await s.cdp('Page.captureScreenshot',{format:'png'})).data,'base64'));
            captures.push({role,source,page:name,width,filename});
          }
        }
      }
    }
    assert.deepEqual(s.browserErrors,[]);
    if(out)await writeFile(`${out}/browser-manifest.json`,JSON.stringify(captures,null,2));
  } finally { await s.close(); }
});
