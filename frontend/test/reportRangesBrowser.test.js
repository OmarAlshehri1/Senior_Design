import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {launchFixtureBrowser,chromePath} from './fixtures/cdpBrowser.js';
import {riyadhToday} from '../src/reports/reportPeriod.js';

test('browser: Riyadh ranges, optional times, invalid dates, empty and large reports and all exports',{skip:!existsSync(chromePath),timeout:90000},async()=>{
 const s=await launchFixtureBrowser({name:'report-ranges',adapter:fileURLToPath(new URL('./fixtures/notificationsApi.js',import.meta.url)),entry:'/test/fixtures/reportsBrowser.jsx',routes:['/reports']});
 const {evaluate,waitFor,cdp}=s;
 const set=async(name,value)=>evaluate(`(()=>{const el=document.querySelector('[name=${name}]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 const posts=()=>evaluate("window.fixture.calls.filter(c=>c.method==='POST'&&c.path==='/reports/business').length");
 const generate=()=>evaluate("document.querySelector('.report-generate').click()");
 const body=()=>evaluate("window.fixture.calls.filter(c=>c.method==='POST'&&c.path==='/reports/business').at(-1).body");
 const waitReady=()=>waitFor("!document.querySelector('.report-generating')&&document.querySelector('.report-summary')");
 try{
  await cdp('Page.navigate',{url:s.origin+'/reports'});await waitFor("document.querySelector('.report-summary')");
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.report-date-fields label')].map(n=>n.textContent)"),['From Date','To Date']);
  assert.equal(await evaluate("document.querySelectorAll('.report-generator-form button[type=submit]').length"),1);
  assert.equal(await evaluate("document.querySelector('.report-time-range').open"),false);
  assert(await evaluate("document.querySelector('.report-time-range summary').textContent.includes('Time range (optional)')"));
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.report-date-fields input')].map(n=>n.max)"),[riyadhToday(),riyadhToday()]);
  for(const [from,to,label,start,end] of [
   ['2026-11-15','2026-11-15','15 Nov 2026','2026-11-14T21:00:00.000Z','2026-11-15T21:00:00.000Z'],
   ['2026-11-09','2026-11-15','9 Nov 2026 – 15 Nov 2026','2026-11-08T21:00:00.000Z','2026-11-15T21:00:00.000Z'],
   ['2026-11-01','2026-11-30','1 Nov 2026 – 30 Nov 2026','2026-10-31T21:00:00.000Z','2026-11-30T21:00:00.000Z']]){
   await set('fromDate',from);await set('toDate',to);await generate();await waitReady();
   assert.equal((await body()).period_start,start);assert.equal((await body()).period_end,end);
   assert.equal(await evaluate("document.querySelector('#report-view-heading').textContent"),label);
   const selected=await evaluate("document.querySelector('.report-library-item[aria-current=true]')?.textContent");assert(selected);
   for(const format of ['PDF','Excel','HTML']){
    await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Download ${format}').click()`);
    await waitFor(`window.fixture.downloads.some(n=>n.endsWith('.${format==='Excel'?'xlsx':format.toLowerCase()}'))`);
   }
  }
  assert(await evaluate("document.querySelector('.report-summary').innerText.includes('30,000')"));
  assert.equal(await evaluate("document.querySelector('.report-full').open"),false);
  await evaluate("document.querySelector('.report-time-range').open=true");
  await set('fromDate','2026-11-15');await set('toDate','2026-11-16');await set('startTime','09:30');await set('endTime','17:00');await generate();await waitReady();
  assert.equal((await body()).period_start,'2026-11-15T06:30:00.000Z');assert.equal((await body()).period_end,'2026-11-16T14:00:00.000Z');
  assert.match(await evaluate("document.querySelector('#report-view-heading').textContent"),/09:30.*17:00/);
  let count=await posts();
  await set('toDate','2026-11-14');await generate();await waitFor("document.querySelector('[role=alert]')?.textContent.includes('To Date')");assert.equal(await posts(),count);
  await set('fromDate','2099-01-01');await set('toDate','2099-01-01');await generate();
  assert(await evaluate("document.querySelector('[name=fromDate]').validity.rangeOverflow"));
  assert.equal(await evaluate("getComputedStyle(document.querySelector('[name=fromDate]')).color"),'rgb(156, 163, 175)');assert.equal(await posts(),count);
  await set('fromDate','2026-02-30');assert.equal(await evaluate("document.querySelector('[name=fromDate]').value"),'');await generate();assert.equal(await posts(),count);
  await set('fromDate','2026-01-01');await set('toDate','2026-01-01');await set('startTime','');await set('endTime','');await generate();
  await waitFor("document.querySelector('.reports-main .report-document-note')?.textContent.includes('No dated transactions')");
  assert.match(await evaluate("document.querySelector('#report-view-heading').textContent"),/1 Jan 2026/);
  for(const width of [1440,390]){
   await cdp('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width<768});await s.settle();await s.pause(350);
   assert(await evaluate(`document.documentElement.scrollWidth<=${width}`));
   if(process.env.REPORT_RANGE_SCREENSHOT)await writeFile(`${process.env.REPORT_RANGE_SCREENSHOT}-${width}.png`,Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'));
  }
  assert.deepEqual(s.browserErrors,[]);
 }finally{await s.close();}
});
