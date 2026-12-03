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

test('complete detail includes Medium/High without failed controls and records actual current closure identity',async()=>{
 const {db,users,teams,transactions,add}=await createReviewFixture();
 const detail=actor=>db.query('select read_feed_detail_report($1,$2) value',[actor,'SYNTHETIC-A']).then(r=>r.rows[0].value);
 try{
  const med=await add(20,{riskScore:65,riskLevel:'MEDIUM'});
  const high=await add(21,{riskScore:82,riskLevel:'HIGH'});
  const normal=await add(22,{riskScore:10,riskLevel:'LOW'});
  await db.query("select act_on_feed_exception($1,'SYNTHETIC-A',$2,'CLOSE',1,'Synthetic genuine workflow closure',null,'DISMISSED')",[users.supervisor,transactions[0]]);
  const report=await detail(users.admin);
  assert(report.schedule.some(t=>t.id===med&&!t.failed));assert(report.schedule.some(t=>t.id===high));
  assert(!report.schedule.some(t=>t.id===normal));
  assert.deepEqual(report.risk_distribution,{LOW:1,MEDIUM:1,HIGH:1});
  assert.equal(report.evaluated_transactions,6);
  const row=report.schedule.find(t=>t.id===transactions[0]);
  assert.equal(row.completion.reviewer_id,users.supervisor);assert.equal(row.completion.reviewer_name,'SYNTHETIC supervisor');
  assert.equal(row.completion.reviewer_role,'SUPERVISOR');assert(row.completion.reviewed_at);
  await db.query("select act_on_feed_exception($1,'SYNTHETIC-A',$2,'NOTE',2,'Synthetic note after closure',null,null)",[users.supervisor,transactions[0]]);
  assert.equal((await detail(users.admin)).schedule.find(t=>t.id===transactions[0]).completion.reviewer_id,users.supervisor);
  assert(!('private_fixture_marker' in row));assert(row.rule_results.every(r=>Object.keys(r).length===2));
  const scoped=await detail(users.supervisor);assert(!scoped.schedule.some(t=>[med,high,normal].includes(t.id)));
  await db.query("select act_on_feed_exception($1,'SYNTHETIC-A',$2,'REOPEN',3,'Synthetic reopen',null,null)",[users.supervisor,transactions[0]]);
  assert.equal((await detail(users.admin)).schedule.find(t=>t.id===transactions[0]).completion,null);
 }finally{await db.close();}
});
