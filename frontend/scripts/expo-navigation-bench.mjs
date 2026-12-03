// Isolated fixture timings: browser rendering and local adapter calls, never live API latency.
import { fileURLToPath } from 'node:url';
import { launchFixtureBrowser } from '../test/fixtures/cdpBrowser.js';
const pages=[['Dashboard','/','.kpi-card'],['Transactions','/transactions','.transactions-table'],['Alerts','/alerts','.alerts-table'],['Cases','/cases','.cases-page table'],['Team Activity','/team-activity','#team-scope-heading'],['Reports','/reports','.report-generator'],['AI Model','/ai-model','.model-active-strip'],['Import','/imports','.company-imports'],['Settings','/settings','#organization-settings-heading']];
const s=await launchFixtureBrowser({name:'expo-performance',adapter:fileURLToPath(new URL('../test/fixtures/notificationsApi.js',import.meta.url)),entry:'/test/fixtures/finalPolishBrowser.jsx',routes:pages.map(([,p])=>p)});
try {
 await s.cdp('Page.navigate',{url:s.origin});await s.waitFor("document.querySelector('.kpi-card') && !document.querySelector('.kpi-value .skeleton')");
 const result=[];
 for(const [name,path,selector] of pages){
  const samples=[];let requests=[];
  for(let run=0;run<3;run++){
   await s.navigate('/profile');await s.waitFor("document.querySelector('#account-information-heading')");
   const before=await s.evaluate('window.fixture.calls.length');
   await s.evaluate('window.expoStart=performance.now()');await s.navigate(path);await s.waitFor(`document.querySelector(${JSON.stringify(selector)})`);await s.settle();
   samples.push(await s.evaluate('performance.now()-window.expoStart'));
   requests=await s.evaluate(`window.fixture.calls.slice(${before}).map(c=>c.path)`);
  }
  result.push({page:name,median_ms:[...samples].sort((a,b)=>a-b)[1],samples_ms:samples,requests});
 }
 console.log(JSON.stringify({environment:'Headless Chrome, local authenticated fixture adapters; warm SPA navigation; 3 samples per page',result},null,2));
}finally{await s.close();}
