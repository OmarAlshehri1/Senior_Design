import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {deflateRawSync} from 'node:zlib';
import {chromePath,launchFixtureBrowser} from './fixtures/cdpBrowser.js';
function crc32(data){let crc=0xffffffff;for(const byte of data){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
function zip(files){let offset=0;const entries=[],directory=[];for(const [name,xml]of Object.entries(files)){const n=Buffer.from(name),body=Buffer.from(xml),compressed=deflateRawSync(body),crc=crc32(body);const h=Buffer.alloc(30);h.writeUInt32LE(0x04034b50);h.writeUInt16LE(20,4);h.writeUInt16LE(8,8);h.writeUInt32LE(crc,14);h.writeUInt32LE(compressed.length,18);h.writeUInt32LE(body.length,22);h.writeUInt16LE(n.length,26);entries.push(h,n,compressed);const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(8,10);c.writeUInt32LE(crc,16);c.writeUInt32LE(compressed.length,20);c.writeUInt32LE(body.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42);directory.push(c,n);offset+=h.length+n.length+compressed.length;}const central=Buffer.concat(directory),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(Object.keys(files).length,8);end.writeUInt16LE(Object.keys(files).length,10);end.writeUInt32LE(central.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...entries,central,end]);}
test('local browser: CSV/XLSX company profile, real completion, cancellation and privacy isolation', {skip:!existsSync(chromePath),timeout:60000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'company-history-'));let s;
 try{
  const csv=join(dir,'history.csv'),xlsx=join(dir,'history.xlsx'),invalid=join(dir,'invalid.csv'),corrupt=join(dir,'corrupt.xlsx');
  await writeFile(csv,'Vendor,Amount,Currency\nAlpha,100,SAR\nBeta,300,SAR\nAlpha,200,SAR\nBeta,10,USD\nGamma,20,USD');await writeFile(invalid,'Vendor\nAlpha');
  const cells=(row,values)=>`<row r="${row}">${values.map((v,i)=>`<c r="${String.fromCharCode(65+i)}${row}" t="inlineStr"><is><t>${v}</t></is></c>`).join('')}</row>`;
  await writeFile(xlsx,zip({'xl/workbook.xml':'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Company history" sheetId="1" r:id="rId1"/></sheets></workbook>','xl/_rels/workbook.xml.rels':'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"/></Relationships>','xl/worksheets/sheet1.xml':`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${cells(1,['Vendor','Amount','Currency'])}${cells(2,['Delta &amp; Co.','40','SAR'])}${cells(3,['Delta &amp; Co.','80','SAR'])}${cells(4,['Other','120','SAR'])}</sheetData></worksheet>`}));
  const damaged = await (await import('node:fs/promises')).readFile(xlsx);
  const central = damaged.indexOf(Buffer.from([0x50,0x4b,0x01,0x02]));damaged.writeUInt32LE(0,central+16);await writeFile(corrupt,damaged);
  s=await launchFixtureBrowser({name:'company-learning',adapter:fileURLToPath(new URL('./fixtures/notificationsApi.js',import.meta.url)),entry:'/test/fixtures/finalPolishBrowser.jsx',routes:['/ai-model','/']});
  const {cdp,evaluate,waitFor}=s;
  const upload=async file=>{const doc=await cdp('DOM.getDocument');const node=await cdp('DOM.querySelector',{nodeId:doc.root.nodeId,selector:'#company-history-file'});await cdp('DOM.setFileInputFiles',{nodeId:node.nodeId,files:[file]});};
  await cdp('Page.navigate',{url:`${s.origin}/ai-model`});await waitFor("document.querySelector('.model-active-strip .badge')?.textContent==='Ready'");
  assert.equal(await evaluate("document.querySelector('.model-all-details').open"),false);
  const before=await evaluate("window.fixture.calls.filter(c=>c.method!=='GET').length");
  await upload(csv);await waitFor("document.body.innerText.includes('Company profile ready')");
  const result=await evaluate("document.querySelector('.company-profile').innerText");assert.match(result,/Historical transactions\s*5/);assert.match(result,/Vendors learned\s*3/);assert.match(result,/SAR 200\.00/);assert.match(result,/Alpha/);assert.equal(await evaluate("document.querySelectorAll('.company-profile-chart').length"),2,'vendor activity and amount distribution');assert.match(result,/Vendor activity[\s\S]*Amount distribution/);
  assert.equal(await evaluate("window.fixture.calls.filter(c=>c.method!=='GET').length"),before,'local profile performs no writes');
  assert.equal(await evaluate("Object.values(localStorage).some(value=>value.includes('Alpha'))"),false);
  for(const width of [1920,1440,1024,430,390]){await cdp('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width<768});await s.settle();assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'));if(process.env.OVERHAUL_SCREENSHOT)await writeFile(`${process.env.OVERHAUL_SCREENSHOT}-learning-ready-${width}.png`,Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'));}
  await upload(xlsx);await waitFor("document.body.innerText.includes('Company profile ready') && document.body.innerText.includes('Delta & Co.')");assert.match(await evaluate("document.querySelector('.company-profile').innerText"),/SAR 80\.00/);
  await upload(corrupt);await waitFor("document.querySelector('.company-learning [role=alert]')?.innerText.includes('damaged')");
  await evaluate("window.originalInflater=window.DecompressionStream;window.DecompressionStream=class {constructor(){throw new TypeError('unsupported')}}");
  await upload(xlsx);await waitFor("document.querySelector('.company-learning [role=alert]')?.innerText.includes('Export the sheet as CSV')");await evaluate("window.DecompressionStream=window.originalInflater;delete window.originalInflater");
  await upload(invalid);await waitFor("document.querySelector('.company-learning [role=alert]')");assert.equal(await evaluate("!!document.querySelector('.company-profile')"),false);
  await evaluate("window.originalArrayBuffer=File.prototype.arrayBuffer;File.prototype.arrayBuffer=function(){return new Promise(resolve=>window.releaseRead=()=>window.originalArrayBuffer.call(this).then(resolve))}");
  await upload(csv);await waitFor("document.querySelector('.company-learning-progress')");await evaluate("[...document.querySelectorAll('button')].find(el=>el.textContent==='Cancel').click();window.releaseRead();File.prototype.arrayBuffer=window.originalArrayBuffer");await s.pause(100);assert.equal(await evaluate("!!document.querySelector('.company-profile')"),false);
  await upload(csv);await waitFor("document.body.innerText.includes('Company profile ready')");await evaluate("window.fixture.change('sup')");await waitFor("!document.querySelector('.company-profile')");
  assert.deepEqual(s.browserErrors,[]);
 }finally{await s?.close();await rm(dir,{recursive:true,force:true});}
});
