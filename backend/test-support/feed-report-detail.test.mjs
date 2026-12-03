import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createReviewFixture} from './feed-review-fixture.mjs';

test('export includes every eligible finding beyond preview, with source, period and team authorization',async()=>{
 const {db,users,teams,add}=await createReviewFixture();
 const detail=(actor=users.admin,source='SYNTHETIC-A',start=null,end=null,team=null)=>db.query('select read_feed_detail_report($1,$2,$3,$4,$5) value',[actor,source,start,end,team]).then(r=>r.rows[0].value);
 try{
  for(let i=10;i<120;i++)await add(i,{failure:'ghost_vendors'});
  const full=await detail();
  assert.equal(full.schedule.length,112);
  assert.equal(full.eligible_findings,112);
  assert.equal(full.schedule_truncated,false);
  assert(full.schedule.every(t=>t.failed));
  assert(full.schedule.every(t=>t.failed_controls && t.vendor_name==='SYNTHETIC Vendor'));
  assert(!JSON.stringify(full).includes('DO_NOT_EXPORT_CONFIGURATION'));
  const scoped=await detail(users.supervisor);
  assert.equal(scoped.schedule.length,111); // Own team's finding plus the authorized unassigned queue.
  assert(!scoped.schedule.some(t=>t.assigned_team==='SYNTHETIC Team B'));
  assert(scoped.schedule.some(t=>t.assigned_team==='SYNTHETIC Team A'));
  assert.equal((await detail(users.admin,'SYNTHETIC-A',null,null,teams.A)).schedule.length,1);
  const bounded=await detail(users.admin,'SYNTHETIC-A','2026-10-24T10:10:00Z','2026-10-24T10:11:00Z');
  assert.equal(bounded.schedule.length,1);
  await assert.rejects(detail(users.auditor),/denied/);
  await assert.rejects(detail(users.admin,'SYNTHETIC-B'),/denied/);
  await assert.rejects(detail(users.supervisor,'SYNTHETIC-A',null,null,teams.B),/eligible/);
  await db.exec('set role authenticated');
  await assert.rejects(detail(),/permission denied/);
  await db.exec('reset role');
 }finally{await db.close();}
});
