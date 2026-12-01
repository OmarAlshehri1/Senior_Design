import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {chromePath,launchFixtureBrowser} from './fixtures/cdpBrowser.js';
const screenshots=process.env.OVERHAUL_SCREENSHOT;
const pages=[
 ['dashboard','/','.kpi-card'],['transactions','/transactions','.transactions-table'],['transaction-detail','/transactions/TX-0001','.risk-assessment'],
 ['alerts','/alerts','.alert-queue,.alerts-table,.alerts-page table'],['vendors','/vendors','.vendors-table, .vendors-page table'],['vendor-detail','/vendors/V-A','.vendor-profile-page'],
 ['import','/imports','.company-imports'],['uploaded-transactions','/feed-review?source_id=acme-upload-2026','.uploaded-transactions-table'],
 ['exceptions','/feed-review?source_id=acme-upload-2026&view=exceptions','.feed-review-table'],['summary','/feed-review?source_id=acme-upload-2026&view=summary','.feed-summary'],
 ['audit-rules','/audit-rules','.rule-card'],['ai-model','/ai-model','.model-active-strip'],['analytics','/analytics','.analytics-page .coverage'],['reports','/reports','.report-generator'],
 ['cases','/cases','.cases-page table'],['case-detail','/cases/case-1','.case-detail-page'],['team','/team-activity','#team-scope-heading'],
 ['users','/users','.user-management-page table'],['user-detail','/users/ali','.user-detail-page .detail-title-row'],['audit-log','/audit-log','.audit-log-page table'],['settings','/settings','#organization-settings-heading'],['profile','/profile','#account-information-heading'],
];
test('local browser: final product review, preserved uploaded evidence and responsive layouts', {skip:!existsSync(chromePath),timeout:240000},async()=>{
 const s=await launchFixtureBrowser({name:'final-polish',adapter:fileURLToPath(new URL('./fixtures/notificationsApi.js',import.meta.url)),entry:'/test/fixtures/finalPolishBrowser.jsx',routes:pages.map(([,p])=>p.split('?')[0])});
 const {cdp,evaluate,waitFor,settle,navigate}=s;
 const captures=[];
 try{
  await cdp('Page.navigate',{url:`${s.origin}/`});await waitFor("document.querySelector('.kpi-card') && !document.querySelector('.kpi-value .skeleton')");
  for(const [name,path,ready] of pages){
   await navigate(path);await waitFor(`document.querySelector(${JSON.stringify(ready)})`);
   await settle();await s.pause(180);
   if(name==='alerts')assert.deepEqual(await evaluate("[...document.querySelectorAll('.alerts-table th')].slice(0,6).map(el=>el.textContent)"),['Severity','Transaction','Reason','Assignee','Status','Time']);
   if(name==='cases')assert.deepEqual(await evaluate("[...document.querySelectorAll('.cases-table th')].slice(0,6).map(el=>el.textContent)"),['Case','Status','Priority','Assignee','Transaction','Updated']);

   for(const width of [1440,1024,430,390,...(['dashboard','transactions','uploaded-transactions','alerts','ai-model','analytics','reports'].includes(name)?[1920]:[])]){
    await cdp('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width<768});await evaluate("window.scrollTo({top:0,left:0,behavior:'instant'})");await settle();await s.pause(260);
    assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'),`${name}: page overflow at ${width}: ${await evaluate("JSON.stringify([...document.querySelectorAll('main *')].filter(el=>el.getBoundingClientRect().right>innerWidth+1&&!el.closest('.table-wrap,.table-container,.feed-results')).slice(0,8).map(el=>[el.tagName,el.className,el.getBoundingClientRect().width]))")}`);
    if(width<768) assert.deepEqual(await evaluate("[...document.querySelectorAll('main button,main input:not([type=checkbox]):not([type=radio]),main select,main summary')].filter(el=>el.checkVisibility()&&el.getBoundingClientRect().width>10&&el.getBoundingClientRect().height>1&&el.getBoundingClientRect().height<44).map(el=>({tag:el.tagName,cls:el.className,text:el.textContent.slice(0,50),height:el.getBoundingClientRect().height}))"),[],`${name}: touch targets at ${width}`);
    if(screenshots){const path=`${screenshots}-${name}-${width}.png`;const png=(await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data;await writeFile(path,Buffer.from(png,'base64'));captures.push({name,width,png});}
   }
  }
  await evaluate("window.fixture.uiEmpty.add('/cases')");await navigate('/cases');await waitFor("document.body.innerText.includes('No cases')");
  await evaluate("window.fixture.uiEmpty.clear();window.fixture.uiErrors.add('/cases')");await navigate('/profile');await navigate('/cases');await waitFor("document.body.innerText.includes('Local review service unavailable.')");
  assert.equal(await evaluate("!!document.querySelector('.state-error')"),true);
  await evaluate("window.fixture.uiErrors.clear();window.fixture.uiHolds.add('/dashboard/summary')");
  // The baseline fixture holds real read responses; a skeleton must not become a zero KPI.
  // Revisiting shows the last authoritative values (identity-scoped cache) with a refresh indicator, never a zero.
  await navigate('/');await waitFor("document.querySelector('.kpi-value .skeleton') || document.querySelector('.area-dist .dash-card-progress')");
  assert.equal(await evaluate("[...document.querySelectorAll('.kpi-card .kpi-value')].some(el=>el.textContent.trim()==='0')"),false);
  await evaluate("window.fixture.uiHolds.clear();window.fixture.uiReleases.splice(0).forEach(resolve=>resolve())");await waitFor("!document.querySelector('.kpi-value .skeleton') && !document.querySelector('.area-dist .dash-card-progress')");
  await navigate('/feed-review?source_id=acme-upload-2026');await waitFor("document.querySelector('.feed-record-link')");
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.uploaded-transactions-table th')].map(el=>el.textContent)"),['Record','Vendor','Amount','Risk','Rule Score','AI Score','Status','Date']);
  await evaluate("document.querySelector('.feed-record-link').click()");await waitFor("document.querySelector('.feed-detail-facts')?.innerText.includes('1250.5')");
  assert.match(await evaluate("document.querySelector('.feed-expanded-row').innerText"),/Coverage[\s\S]*5\/5/);
  await evaluate("document.querySelector('.feed-technical summary').click()");
  for(const label of ['Office Supplies','2026-11-28','Arrival time','Invoice','INV-2026-001','Clock','SOURCE_DATE'])assert.ok((await evaluate("document.querySelector('.feed-expanded-row').innerText")).includes(label),label);
  const overlayViewports=async(name,selector)=>{
   for(const width of [1440,1024,430,390]){
    await cdp('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width<768});await settle();await s.pause(260);
    assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'),`${name}: overflow at ${width}`);
    if(width<768)assert.deepEqual(await evaluate(`[...document.querySelectorAll('${selector} button,${selector} select,${selector} input:not([type=checkbox]):not([type=radio])')].filter(el=>el.checkVisibility()&&el.getBoundingClientRect().width>10&&el.getBoundingClientRect().height<44).map(el=>el.textContent)`),[],`${name}: touch targets`);
    if(screenshots)await writeFile(`${screenshots}-${name}-${width}.png`,Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'));
   }
  };
  await navigate('/alerts');await waitFor("document.querySelector('[aria-label^=\"More actions for alert\"]')");
  await evaluate("document.querySelector('[aria-label^=\"More actions for alert\"]').click()");await waitFor("document.querySelector('[role=menuitem]')");
  await evaluate("[...document.querySelectorAll('[role=menuitem]')].find(el=>el.textContent==='Assign').click()");await waitFor("document.querySelector('.assignment-dialog option[value=ali]')");
  await overlayViewports('assignment','.assignment-dialog');
  await evaluate("[...document.querySelectorAll('.assignment-dialog button')].find(el=>el.textContent==='Close').click()");
  await navigate('/');await waitFor("[...document.querySelectorAll('button')].some(el=>el.textContent.includes('Run live transaction'))");
  await evaluate("[...document.querySelectorAll('button')].find(el=>el.textContent.includes('Run live transaction')).click()");await waitFor("document.querySelector('[role=dialog] input[name=id]')");
  await overlayViewports('live-transaction','[role=dialog]');
  await evaluate("document.querySelector('[role=dialog] button[aria-label=\"Close live transaction\"]')?.click() || [...document.querySelectorAll('[role=dialog] button')].find(el=>el.textContent==='Close')?.click()");
  await waitFor("!document.querySelector('[role=dialog]')");
  await evaluate("window.fixture.add('admin',{id:'qa-notice',type:'SYSTEM_NOTICE',title:'Review ready',message:'A local review is ready.',resourceType:'TRANSACTION',resourceId:'TX-0001'});window.fixture.emit()");
  await evaluate("document.querySelector('[aria-label=\"Open notifications\"]').click()");await waitFor("document.querySelector('#notification-center')");
  await overlayViewports('notifications','#notification-center');
  assert.deepEqual(s.browserErrors,[]);assert.deepEqual(await evaluate('window.fixture.unexpected'),[]);
  if(screenshots){
   // Contact sheets let the reviewer inspect every page at each requested width.
   for(const width of [1440,1024,430,390]){
    const html=`<html><body style="margin:0;background:#e9edf3;font:14px system-ui"><div style="display:grid;grid-template-columns:repeat(4,1fr);gap:16px;padding:16px">${captures.filter(c=>c.width===width).map(c=>`<figure style="margin:0;background:white;padding:8px"><figcaption style="font-weight:700;padding:8px">${c.name} · ${c.width}</figcaption><img style="width:100%;height:340px;object-fit:contain;object-position:top" src="data:image/png;base64,${c.png}"></figure>`).join('')}</div></body></html>`;
    const tree=await cdp('Page.getFrameTree');await cdp('Page.setDocumentContent',{frameId:tree.frameTree.frame.id,html});
    await cdp('Emulation.setDeviceMetricsOverride',{width:1920,height:2400,deviceScaleFactor:1,mobile:false});await settle();await s.pause(150);
    await writeFile(`${screenshots}-contact-${width}.png`,Buffer.from((await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
   }
  }
 }finally{await s.close();}
});
