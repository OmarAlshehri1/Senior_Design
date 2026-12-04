import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {launchFixtureBrowser} from './fixtures/cdpBrowser.js';

test('saved import survives route loss and expired-session recovery without another upload or confirm',{timeout:60000},async()=>{
 const s=await launchFixtureBrowser({name:'import-recovery',adapter:fileURLToPath(new URL('./fixtures/companyImportApi.js',import.meta.url)),entry:'/test/fixtures/companyImportBrowser.jsx',routes:['/__phase1','/']});
 try{
  await s.cdp('Page.navigate',{url:s.origin+'/__phase1'});await s.waitFor("document.querySelector('.import-go')");
  await s.evaluate("window.fixture.saved=true");await s.navigate('/');await s.waitFor("document.querySelector('[data-active-source]')");await s.navigate('/__phase1');await s.waitFor("document.querySelector('.import-saved button')");
  await s.evaluate("document.querySelector('.import-saved button').click()");await s.waitFor("document.querySelector('.import-status')?.innerText.includes('14 of 23')");
  await s.navigate('/');await s.waitFor("document.querySelector('[data-active-source]')");await s.navigate('/__phase1');await s.waitFor("document.querySelector('.import-saved button')");
  await s.evaluate("window.fixture.progressStatus=401;document.querySelector('.import-saved button').click()");await s.waitFor("document.querySelector('.import-error')?.innerText.includes('Server processing is not cancelled')");
  assert.equal(await s.evaluate("Boolean(document.querySelector('.import-status'))"),false);
  // Simulates returning after authorized sign-in: retrieve existing server history again.
  await s.navigate('/');await s.waitFor("document.querySelector('[data-active-source]')");await s.evaluate("window.fixture.progressStatus=0;window.fixture.pending=0");await s.navigate('/__phase1');await s.waitFor("document.querySelector('.import-saved button')");await s.evaluate("document.querySelector('.import-saved button').click()");await s.waitFor("document.querySelector('[data-active-source]')?.innerText==='uploaded:company-a'");
  assert.equal(await s.evaluate("window.fixture.calls.some(c=>c.method==='UPLOAD'||c.path.endsWith('/confirm')||c.path.endsWith('/preview'))"),false);
  assert.deepEqual(s.browserErrors,[]);
 }finally{await s.close();}
});
