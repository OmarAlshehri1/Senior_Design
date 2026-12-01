import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyzeCompanyHistory,parseHistoryCsv,readCompanyHistory,HISTORY_LIMITS} from '../src/model/companyHistory.js';
const profile=csv=>analyzeCompanyHistory(parseHistoryCsv(csv));
test('CSV quotes, escaped quotes, newlines, BOM, and alternate delimiters preserve real values',()=>{
 assert.deepEqual(parseHistoryCsv('\uFEFFVendor,Amount,Currency\r\n"Alpha, Inc.","1,200.50",SAR\r\n"Line\nVendor",42,SAR').rows,[['Vendor','Amount','Currency'],['Alpha, Inc.','1,200.50','SAR'],['Line\nVendor','42','SAR']]);
 assert.equal(profile('Vendor;Amount;Currency\n"Al""pha";100;SAR').mostFrequent,'Al"pha');
 assert.equal(profile('vendor\tamount\ncafé\t100').records,1);
});
test('profile calculates all counts, median, vendor frequencies and largest-currency statistics from rows',()=>{
 const p=profile('Vendor,Amount,Currency\nAlpha,100,SAR\nBeta,300,SAR\nALPHA,200,SAR\nBeta,10,USD\nGamma,20,USD');
 assert.deepEqual([p.records,p.vendorCount,p.mostFrequent,p.currency,p.typical,p.amountCount],[5,3,'Alpha','SAR',200,5]);
 assert.deepEqual(p.chart.items.map(i=>[i.name,i.count]),[['Alpha',2],['Beta',2],['Gamma',1]]);
 assert.deepEqual(p.currencies.map(g=>[g.currency,g.count,g.median]),[['SAR',3,200],['USD',2,15]]);
});
test('missing values remain explicit; no currency is invented, and negatives are valid amounts',()=>{
 const p=profile('Vendor,Amount,Currency\nAlpha,100,SAR\n,,SAR\nBeta,bad,SAR\nAlpha,(50),SAR');
 assert.deepEqual([p.records,p.missingAmounts,p.missingVendors,p.amountCount,p.typical,p.currency],[4,2,1,2,25,'SAR']);
 assert.equal(profile('Amount\n0\n0').typical,0);
 assert.equal(profile('Amount\n100').currency,'');
 assert.equal(profile('Amount\n1\n2').typical,1.5);
});
test('missing vendors use one amount chart without fabricated vendor metrics',()=>{
 const p=profile('Amount,Currency\n0,SAR\n10,SAR\n20,SAR\n30,SAR\n40,SAR');
 assert.equal(p.vendorCount,0);assert.equal(p.mostFrequent,null);assert.equal(p.chart.title,'Amount distribution · SAR');
 assert.equal(p.chart.items.reduce((sum,i)=>sum+i.count,0),5);
 assert.equal(profile('Amount\n10\n10').chart.items.length,1);
});
test('malformed, ambiguous and empty files fail instead of manufacturing a profile',()=>{
 for(const csv of ['', 'Vendor,Amount\n"open,123', 'Vendor,Amount\nAlpha,1,extra','Vendor,Amount\nAlpha,"12"bad','Vendor\nAlpha','Amount,Total\n100,200','Amount,Amount\n1,2','Amount\nNaN']) assert.throws(()=>profile(csv));
 assert.throws(()=>profile('Amount\n1,25'),/more values/);
 assert.throws(()=>profile('Amount\n"1,25"'),/No valid amounts/);
});
test('file size, extension, cancellation and row/column bounds are enforced locally',async()=>{
 await assert.rejects(readCompanyHistory({name:'history.exe',size:1}),/CSV or XLSX/);
 await assert.rejects(readCompanyHistory({name:'history.csv',size:HISTORY_LIMITS.bytes+1}),/10 MiB/);
 const controller=new AbortController();controller.abort();await assert.rejects(readCompanyHistory({name:'history.csv',size:1},{signal:controller.signal}),{name:'AbortError'});
 assert.throws(()=>parseHistoryCsv(Array.from({length:129},(_,i)=>`c${i}`).join(',')),/128 columns/);
 assert.throws(()=>parseHistoryCsv('Amount\n'+'1\n'.repeat(50001)),/50,000/);
 const data=new TextEncoder().encode('Amount\n100\n200');
 const result=await readCompanyHistory({name:'history.csv',size:data.length,arrayBuffer:async()=>data.buffer});assert.equal(result.typical,150);
});

test('currency in a real company amount heading is read from the file, never assumed',()=>{
 const sample=profile('transaction_id,vendor_name,amount_sar\nTX-1,Alpha,100\nTX-2,Beta,300');
 assert.equal(sample.currency,'SAR');assert.equal(sample.typical,200);
 assert.equal(profile('Vendor,Amount (USD)\nAlpha,10').currency,'USD');
 assert.throws(()=>profile('Vendor,Amount_tax\nAlpha,10'),/Add an Amount column/);
 assert.equal(profile('Vendor,Amount\nAlpha,SAR 100').currency,'SAR');
 assert.throws(()=>profile('Vendor,Amount_SAR,Currency\nAlpha,100,USD'),/currency value conflicts/);
});
