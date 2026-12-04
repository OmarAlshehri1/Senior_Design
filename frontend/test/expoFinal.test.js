import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readCompanyHistory } from '../src/model/companyHistory.js';
import { vendorHistory } from '../src/services/vendorHistory.js';
import { createNotificationSound, SOUND_PREFERENCE_KEY } from '../src/notifications/notificationSound.js';

const file = body => ({ name: 'history.csv', size: body.length, arrayBuffer: async () => new TextEncoder().encode(body).buffer });
test('progress reports real row prefixes, deduplicated vendors, currency totals and final averages', async () => {
  const rows = Array.from({ length: 751 }, (_, i) => `${i < 500 ? 'Alpha' : 'Beta'},${i + 1},${i % 2 ? 'USD' : 'SAR'},Retail`);
  const updates = [];
  const result = await readCompanyHistory(file('Vendor,Amount,Currency,Category\n' + rows.join('\n')), { onProgress: progress => updates.push(progress) });
  assert.deepEqual(updates.filter(p => p.processed > 0).map(p => p.processed), [250, 500, 750, 751]);
  for (const update of updates.filter(p => p.processed > 0)) {
    assert.equal(update.vendors.reduce((sum, v) => sum + v.count, 0), update.processed);
    assert.equal(new Set(update.vendors.map(v => v.name)).size, update.vendors.length);
    assert.equal(update.validated + update.attention, update.processed);
  }
  assert.equal(updates.find(p => p.processed === 250).vendors.length, 1);
  assert.equal(updates.find(p => p.processed === 750).vendors.length, 2);
  assert.equal(result.records, 751);
  assert.equal(result.currencies.reduce((sum, g) => sum + g.total, 0), 751 * 752 / 2);
  assert.equal(result.vendors[0].currencies.SAR.average, 250);
  assert.equal(result.vendors[0].currencies.USD.average, 251);
  assert.equal(updates.at(-1).stage, 7);
});
test('missing rows require attention once; cancellation stops aggregation without a success', async () => {
  const p = await readCompanyHistory(file('Vendor,Amount,Currency\nAlpha,10,SAR\n,20,SAR\nBeta,wrong,SAR\nGamma,30,\n,wrong,'));
  assert.equal(p.validatedRows, 1); assert.equal(p.attentionRows, 4);
  const unknown=await readCompanyHistory(file('Vendor,Amount,Currency\nRecorded vendor,10,BAD'));
  assert.equal(unknown.validatedRows,0);assert.equal(unknown.attentionRows,1);assert.equal(unknown.currencies[0].currency,'BAD');
  const controller = new AbortController();
  await assert.rejects(readCompanyHistory(file('Amount\n1\n2'), { signal: controller.signal, onProgress: p => { if (p.stage === 2) controller.abort(); } }), { name: 'AbortError' });
});
test('connected vendor history never combines currencies, missing amounts, or partial range examples', () => {
  const tx = [100,200,300,400,500].map(amount => ({amount,currency:'USD'}));
  tx.push({amount:1e9,currency:'SAR'}, {amount:null,currency:'USD'}, {amount:'',currency:'USD'});
  assert.deepEqual(vendorHistory(tx, 'USD'), {count:5,currency:'USD',average:300,min:100,max:500,normalMin:140,normalMax:460});
  assert.equal(vendorHistory(tx, 'EUR'), null);
});
const memory = () => { const map = new Map(); return { getItem: key => map.get(key), setItem: (key, value) => map.set(key, value) }; };
const note = (id, type) => ({id,type,resourceType:'ALERT',resourceId:id,readAt:null});
test('audio is silent by default, low is silent, new alerts chime once, reload and duplicate delivery stay silent', async () => {
  const storage = memory(), session = memory(), starts = [];
  const context = { state: 'running', currentTime: 0, destination: {}, createOscillator: () => ({ frequency: {}, connect(){}, disconnect(){}, start(at){ starts.push(at); }, stop(){} }), createGain: () => ({ gain: {setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){},disconnect(){} }) };
  const create = () => createNotificationSound({ storage, session, createContext: () => context });
  const sound = create(); assert.equal(sound.enabled, false);
  sound.setEnabled(true); await sound.unlock(); assert.equal(storage.getItem(SOUND_PREFERENCE_KEY), 'on');
  assert.equal(sound.playFresh([note('low','LOW_RISK_ALERT')]), false);
  const medium = note('medium','MEDIUM_RISK_ALERT'); assert.equal(sound.playFresh([medium]), true); assert.equal(starts.length, 1);
  assert.equal(sound.playFresh([medium,medium]), false); assert.equal(starts.length, 1);
  const reloaded = create(); await reloaded.unlock(); assert.equal(reloaded.playFresh([medium]), false);
  assert.equal(sound.playFresh([note('high','HIGH_RISK_ALERT')]), true); assert.equal(starts.length, 3);
  sound.setEnabled(false); assert.equal(sound.playFresh([note('muted','HIGH_RISK_ALERT')]), false);
  context.state = 'suspended'; sound.setEnabled(true); assert.equal(sound.playFresh([note('blocked','HIGH_RISK_ALERT')]), false);
  context.state = 'running'; assert.equal(sound.playFresh([note('blocked','HIGH_RISK_ALERT')]), false, 'autoplay-denied events are never queued for replay');
});

test('vendor selection keeps name-only registry identities distinct from internal row IDs', async () => {
  const { normalizeVendor } = await import('../src/vendors/vendorModel.js');
  const vendor = normalizeVendor({ id: 'internal-row-id', vendorId: null, name: 'Name-only supplier', monitoringStatus: 'NORMAL' });
  assert.equal(vendor.id, 'internal-row-id'); assert.equal(vendor.vendorId, null);
  assert.equal(normalizeVendor({ id: 'V-1', name: 'Supplier', monitoringStatus: 'NORMAL' }).vendorId, 'V-1');
});

test('unregistered vendor history uses all authorized pages and exact identity; outages never become empty profiles', async () => {
  const { loadLiveVendorHistory } = await import('../src/services/liveVendorHistory.js');
  const queries = [];
  const services = { vendors: { getVendor: async () => { throw {status:404}; } }, transactions: { list: async ({query}) => {
    queries.push(query);
    return {total:101,items: query.page===1 ? [{id:'a',vendorId:'UNREGISTERED',amount:100,currency:'USD'},{id:'other',vendorId:'OTHER',amount:100000,currency:'USD'}] : [{id:'a',vendorId:'UNREGISTERED',amount:100,currency:'USD'},{id:'b',vendorId:'UNREGISTERED',amount:300,currency:'USD'}]};
  } } };
  assert.deepEqual(await loadLiveVendorHistory({vendorId:'UNREGISTERED',vendorName:'Recorded supplier'},services),[{amount:100,currency:'USD'},{amount:300,currency:'USD'}]);
  assert.deepEqual(queries.map(q=>q.page),[1,2]);
  await assert.rejects(loadLiveVendorHistory({vendorId:'x'},{...services,vendors:{getVendor:async()=>{throw Object.assign(new Error('Unavailable'),{status:503});}},transactions:{list:async()=>({items:[],total:0})}}),/Unavailable/);
});

test('notification read retries a transient outage once; auth, cancellation and writes never retry', async () => {
  const { createNotificationService } = await import('../src/notifications/notificationService.js');
  let calls=0,pauses=0,writes=0;
  const service=createNotificationService({get:async()=>{calls++;if(calls===1)throw {status:503};return {items:[],unread_count:0};},post:async()=>{writes++;throw {status:503};}},async()=>{pauses++;});
  assert.equal((await service.listNotifications()).unreadCount,0);assert.equal(calls,2);assert.equal(pauses,1);
  await assert.rejects(service.markAllNotificationsRead());assert.equal(writes,1);
  for(const status of [401,403,429]){let n=0;await assert.rejects(createNotificationService({get:async()=>{n++;throw {status};}},async()=>assert.fail('no retry')).listNotifications());assert.equal(n,1);}
  let n=0;await assert.rejects(createNotificationService({get:async()=>{n++;throw {status:503};}},async()=>{}).listNotifications());assert.equal(n,2);
});
