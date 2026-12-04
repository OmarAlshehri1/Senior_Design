import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {launchFixtureBrowser} from './fixtures/cdpBrowser.js';

test('review state stays authoritative during a same-transaction refresh and clears across identities', {timeout:60000}, async()=>{
 const s=await launchFixtureBrowser({name:'expo-review-refresh',adapter:fileURLToPath(new URL('./fixtures/notificationsApi.js',import.meta.url)),entry:'/test/fixtures/finalPolishBrowser.jsx',routes:['/','/transactions/TX-0001']});
 try{
  await s.cdp('Page.navigate',{url:s.origin});await s.waitFor('window.fixture');
  await s.evaluate(`(async()=>{const {apiClient}=await import('/test/fixtures/notificationsApi.js');const get=apiClient.get;window.holdReview=false;apiClient.get=async(path,options)=>{if(path==='/reviews/TRANSACTION/TX-0001'){if(window.holdReview)await new Promise(resolve=>window.releaseReview=resolve);return {items:[{id:'actual-fixture-review',action:'REVIEWED',actor_name:'Recorded reviewer',actor_role:'ADMIN',created_at:'2026-12-04T10:00:00Z'}]};}return get(path,options);};})()`);
  await s.navigate('/transactions/TX-0001');await s.waitFor("document.querySelector('#review-state-heading')?.closest('.panel').innerText.includes('Recorded reviewer')");
  await s.evaluate("window.holdReview=true;[...document.querySelectorAll('button')].find(b=>b.textContent==='Refresh transaction').click()");await s.waitFor('window.releaseReview');
  const review=await s.evaluate("document.querySelector('#review-state-heading').closest('.panel').innerText");assert.match(review,/Reviewed/);assert.match(review,/Recorded reviewer/);assert.doesNotMatch(review,/Not Reviewed/);
  await s.evaluate('window.holdReview=false;window.releaseReview();delete window.releaseReview');await s.pause(100);
  await s.evaluate("window.holdReview=true;window.fixture.change('sup')");await s.waitFor('window.releaseReview');
  const fresh=await s.evaluate("document.querySelector('#review-state-heading')?.closest('.panel').innerText || ''");assert.doesNotMatch(fresh,/Recorded reviewer/);
  await s.evaluate('window.holdReview=false;window.releaseReview()');await s.waitFor("document.querySelector('#review-state-heading')?.closest('.panel').innerText.includes('Recorded reviewer')");
  assert.deepEqual(s.browserErrors,[]);
 }finally{await s.close();}
});
