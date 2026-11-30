import {test,after,beforeEach,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
const db=new PGlite({extensions:{pgcrypto}});after(()=>db.close());
await db.exec("create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}'::jsonb)");
const directory=new URL('../migrations/',import.meta.url),migration='20261130220000_auditor_transaction_visibility.sql';
// Only migrations before Phase 3; later forward migrations replace Phase 3 functions.
for(const name of (await readdir(directory)).filter(n=>n.endsWith('.sql')&&n<migration).sort()) await db.exec(await readFile(new URL(name,directory),'utf8'));
let isolated=false;
const scalar=async(sql,args=[])=>{
 if(isolated) await db.exec('savepoint query_check');
 try { const value=Object.values((await db.query(sql,args)).rows[0])[0];if(isolated) await db.exec('release savepoint query_check');return value; }
 catch(error) { if(isolated) await db.exec('rollback to savepoint query_check;release savepoint query_check');throw error; }
};
const users={};
for(const [i,name,role] of [[1,'admin','ADMIN'],[2,'supervisor','SUPERVISOR'],[3,'a','AUDITOR'],[4,'b','AUDITOR'],[5,'empty','AUDITOR']]) {
 const id=`10000000-0000-4000-8000-${String(i).padStart(12,'0')}`;users[name]=id;
 await db.query('insert into auth.users(id,email) values($1,$2)',[id,`${name}@example.test`]);
 await db.query("update public.user_profiles set name=$2,role=$3,account_status='ACTIVE' where id=$1",[id,name,role]);
}
const team=await scalar("insert into public.audit_teams(name,supervisor_id,created_by) values('Local team',$1,$2) returning id",[users.supervisor,users.admin]);
for(const name of ['a','b','empty']) await db.query('insert into public.audit_team_memberships(user_id,team_id,added_by) values($1,$2,$3)',[users[name],team,users.admin]);
await db.exec("insert into public.transactions(id,amount,completeness_status) values('archived',12,'PARTIAL')");
const dataset=await scalar(`insert into public.primary_datasets(dataset_key,label,source_schema,currency,expected_rows,expected_amount,expected_vendors,source_sha256,model_version,model_sha256,model_bucket,model_object,model_threshold,scored_at,provenance)
 values('expo-local','Local authorization fixture','PAYMENTS_SIMULATION_WORKBOOK','USD',5,10000,1,repeat('b',64),'payments-primary-no-calendar-1.0.0',repeat('a',64),'private-models','local.joblib',99.51,clock_timestamp(),'{"registry_basis":"SIMULATION_WORKBOOK"}') returning id`);
await db.query("insert into public.approved_vendors(dataset_id,vendor_id,vendor_name,source_reference) values($1,'V-1','Local Supplier','fixture')",[dataset]);
const rows=[['00-secret',9000,30,8000,10000,8800,'Secret'],['10-alert',100,0,0,5000,2000,'Allowed Alpha'],['20-case',200,6,4000,10000,6400,'Allowed Beta'],['30-both',300,30,8000,10000,8800,'Allowed Alpha'],['40-colleague',400,0,0,5000,2000,'Colleague']].map(([id,amount,mask,rule,ai,risk,category],i)=>({id,source_row:i+2,transaction_timestamp:`2026-11-${30-i}T12:00:00Z`,amount,category,vendor_id:'V-1',vendor_name:'Local Supplier',invoice_number:`INV-${i}`,currency:'USD',created_by:'actor-a',approved_by:'actor-b',approver_role:'SUPERVISOR',approval_limit:100,completeness_status:'COMPLETE',missing_fields:[],primary_rule_mask:mask,primary_rule_scaled:rule,primary_ai_scaled:ai,primary_risk_scaled:risk,primary_duplicate_count:1,primary_window_count:0,primary_window_total:amount,primary_raw_severity:0.6}));
await scalar('select public.import_primary_payment_batch($1::smallint,0,$2::jsonb)',[dataset,JSON.stringify(rows)]);
await scalar('select public.seal_primary_dataset($1::smallint)',[dataset]);
await scalar('select public.activate_primary_dataset($1::smallint,0::smallint)',[dataset]);
async function alert(id,assignee) {
 await db.query("insert into public.alerts(id,transaction_id,severity,title,description,reason,risk_score,risk_scoring_version,request_received_at) values($1,$2,'HIGH','Local alert','Local description','Local reason',88,'1.0.0',clock_timestamp())",[`AL-${id}`,id]);
 if(assignee) await scalar("select public.record_alert_assignment($1,$2,'ASSIGNED',$3,null)",[users.admin,`AL-${id}`,assignee]);
}
for(const id of ['10-alert','30-both','archived']) await alert(id,users.a);
await alert('40-colleague',users.b);
const createCase=(actor,type,id,assignee)=>scalar("select public.create_case($1,$2,$3,'Local case','Local description','MEDIUM',null,$4)",[actor,type,id,assignee]);
await createCase(users.admin,'TRANSACTION','20-case',users.a);
await createCase(users.a,'ALERT','AL-30-both',null);
await createCase(users.a,'TRANSACTION','00-secret',null); // pre-fix attack must not acquire a grant
const caseId=await scalar("select id from public.audit_cases where transaction_id='20-case'");
const alertCaseId=await scalar("select id from public.audit_cases where transaction_id='30-both'");
const legacyCaseId=await scalar("select id from public.audit_cases where transaction_id='00-secret'");
const publicReads=[['get_dashboard_summary',[]],['get_dashboard_categories',[]],['list_vendor_monitoring',[1,25,null]],['search_vendor_monitoring',[1,25,null,'Local']],['get_vendor_monitoring_bundle',['V-1']]];
const invoke=(name,actor,args=[])=>scalar(`select public.${name}(${[actor,...args].map((_,i)=>'$'+(i+1)).join(',')})`,[actor,...args]);
function stable(value) { if(Array.isArray(value)) return value.map(stable); if(value&&typeof value==='object') return Object.fromEntries(Object.entries(value).filter(([k])=>k!=='generated_at').map(([k,v])=>[k,stable(v)])); return value; }
const baseline={};for(const who of ['admin','supervisor']) baseline[who]=await Promise.all(publicReads.map(async([name,args])=>stable(await invoke(name,users[who],args))));
await db.exec(await readFile(new URL(migration,directory),'utf8'));
beforeEach(async()=>{await db.exec('begin');isolated=true;});afterEach(async()=>{isolated=false;await db.exec('rollback');});
const read=(actor=users.a,o={})=>scalar('select public.read_auditor_transactions($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',[actor,o.primary??true,o.id??null,o.page??1,o.size??25,o.search??null,o.sort??'newest',o.risk??null,o.rule??null,o.category??null,o.uncategorized??false,o.options??false]);
const ids=result=>result.items.map(row=>row.id);

test('distinct alert-only, trusted case-only, both grants; same-team, empty and legacy self-grants',async()=>{
 assert.deepEqual(ids(await read()),['10-alert','20-case','30-both']);assert.equal((await read()).total,3);
 assert.deepEqual(ids(await read(users.b)),['40-colleague']);assert.deepEqual(await read(users.empty),{items:[],total:0});
 assert.deepEqual(await read(users.a,{id:'unknown'}),await read(users.a,{id:'00-secret'}));
 await createCase(users.admin,'TRANSACTION','10-alert',users.a);assert.equal((await read()).total,3);
});
test('disabled user and manager identities cannot invoke Auditor RPC',async()=>{
 await db.query("update public.user_profiles set account_status='DISABLED' where id=$1",[users.a]);
 await assert.rejects(read(),/Active Auditor/);await assert.rejects(read(users.admin),/Active Auditor/);
});
test('latest case provenance must match current assignee; ambiguous history fails closed',async()=>{
 await scalar('select public.assign_case($1,$2,$3,null)',[users.admin,legacyCaseId,users.b]);assert.equal((await read(users.b,{id:'00-secret'})).total,1);
 await db.query('update public.audit_cases set assigned_to=$1 where id=$2',[users.a,legacyCaseId]);assert.equal((await read(users.a,{id:'00-secret'})).total,0);
 await db.query("insert into public.case_assignment_history(case_id,assignee_id,actor_id,actor_name,actor_role,action,created_at) values($1,$2,$3,'local','ADMIN','ASSIGNED','2030-01-01'),($1,$4,$4,'local','AUDITOR','ASSIGNED','2030-01-01')",[legacyCaseId,users.a,users.admin,users.b]);assert.equal((await read(users.a,{id:'00-secret'})).total,0);
});
test('same-session reassignment/unassignment revokes only after the final independent grant disappears',async()=>{
 await scalar("select public.record_alert_assignment($1,'AL-30-both','REASSIGNED',$2,null)",[users.admin,users.b]);assert.equal((await read(users.a,{id:'30-both'})).total,1);
 await scalar('select public.assign_case($1,$2,$3,null)',[users.admin,alertCaseId,users.b]);assert.equal((await read(users.a,{id:'30-both'})).total,0);
 await scalar("select public.record_alert_assignment($1,'AL-30-both','UNASSIGNED',null,null)",[users.admin]);assert.equal((await read(users.b,{id:'30-both'})).total,1);
 await scalar('select public.assign_case($1,$2,$3,null)',[users.admin,alertCaseId,users.supervisor]);assert.equal((await read(users.b,{id:'30-both'})).total,0);
 await scalar("select public.record_alert_assignment($1,'AL-10-alert','UNASSIGNED',null,null)",[users.admin]);assert.equal((await read(users.a,{id:'10-alert'})).total,0);
});
test('reviewed alerts and resolved/closed cases retain personal grants',async()=>{
 await db.exec("update public.alerts set status='REVIEWED',reviewed_at=clock_timestamp() where id='AL-10-alert'");
 await db.query("update public.audit_cases set status='RESOLVED' where id=$1",[caseId]);assert.equal((await read()).total,3);
 await db.query("update public.audit_cases set status='CLOSED',closed_at=clock_timestamp(),closure_decision='APPROVED' where id=$1",[caseId]);assert.equal((await read()).total,3);
});
test('archived READY detail honors grants; active list excludes archive; legacy mode stays scoped',async()=>{
 assert.equal((await read(users.a,{id:'archived'})).items[0].dataset_active,false);assert.equal(ids(await read()).includes('archived'),false);
 assert.equal(ids(await read(users.a,{primary:false})).includes('archived'),true);assert.deepEqual((await read(users.a,{primary:false,options:true})).risk_levels,[]);
});
test('scope precedes search/filter/exact count/sort/page; options and mixed-risk capability stay scoped',async()=>{
 assert.deepEqual(await read(users.a,{page:20,size:1}),{items:[],total:3});assert.deepEqual(ids(await read(users.a,{size:1})),['10-alert']);assert.equal((await read(users.a,{size:1})).total,3);
 assert.deepEqual(ids(await read(users.a,{page:2,size:1})),['20-case']);assert.equal((await read(users.a,{search:'Secret'})).total,0);assert.equal((await read(users.a,{search:'Allowed'})).total,3);
 for(const sort of ['oldest','highest-amount','highest-risk']) assert.deepEqual(ids(await read(users.a,{sort})),['30-both','20-case','10-alert']);
 for(const sort of ['newest','lowest-amount','lowest-risk']) assert.deepEqual(ids(await read(users.a,{sort})),['10-alert','20-case','30-both']);
 assert.deepEqual(ids(await read(users.a,{risk:'medium',rule:'review'})),['20-case']);assert.deepEqual(ids(await read(users.a,{risk:'low',rule:'passed'})),['10-alert']);assert.deepEqual(ids(await read(users.a,{risk:'high',category:'Allowed Alpha'})),['30-both']);
 assert.equal((await read(users.a,{uncategorized:true})).total,0);assert.deepEqual((await read(users.a,{options:true})).categories,['Allowed Alpha','Allowed Beta']);assert.deepEqual((await read(users.empty,{options:true})).categories,[]);
 await db.query("insert into public.transactions(id,completeness_status) values('new-manual','PARTIAL')");await alert('new-manual',users.b);
 assert.equal((await read(users.a,{options:true})).risk_levels.length,3);
 await scalar("select public.record_alert_assignment($1,'AL-new-manual','REASSIGNED',$2,null)",[users.admin,users.a]);assert.deepEqual((await read(users.a,{options:true})).risk_levels,[]);await assert.rejects(read(users.a,{risk:'high'}),/filtering unavailable/);
});
test('self-created transaction cases rejected; authorized alert-to-case workflow preserved',async()=>{
 for(const id of ['00-secret','unknown','10-alert']) await assert.rejects(createCase(users.a,'TRANSACTION',id,null),/transaction-sourced case creation denied/);
 const count=await scalar('select count(*)::int from public.audit_cases');await createCase(users.a,'ALERT','AL-10-alert',null);assert.equal(await scalar('select count(*)::int from public.audit_cases'),count+1);
 await assert.rejects(createCase(users.b,'ALERT','AL-10-alert',null),/Source alert access denied/);
});
test('transaction review/history deny unknown and unauthorized IDs identically and recheck current grants',async()=>{
 for(const id of ['00-secret','unknown']) {
  await assert.rejects(invoke('list_scoped_review_records',users.a,['TRANSACTION',id,1,25]),/Review target not found/);
  await assert.rejects(invoke('record_review_action',users.a,['TRANSACTION',id,'NOTE_ADDED','local']),/Review target not found/);
 }
 await invoke('record_review_action',users.a,['TRANSACTION','10-alert','NOTE_ADDED','local']);assert.equal((await invoke('list_scoped_review_records',users.a,['TRANSACTION','10-alert',1,25])).total,1);
 await scalar("select public.record_alert_assignment($1,'AL-10-alert','UNASSIGNED',null,null)",[users.admin]);await assert.rejects(invoke('list_scoped_review_records',users.a,['TRANSACTION','10-alert',1,25]),/Review target not found/);
});
test('vendor list/search/detail/risk history preserve registry access but restrict transaction metrics',async()=>{
 for(const name of ['list_vendor_monitoring','search_vendor_monitoring']) {
  const args=name.startsWith('search')?[1,25,null,'Local']:[1,25,null];const result=await invoke(name,users.a,args);
  assert.equal(result.total,1);assert.equal(result.items[0].transactionCount,3);assert.equal(Number(result.items[0].totalTransactionValue),600);
  const empty=await invoke(name,users.empty,args);assert.equal(empty.items[0].transactionCount,0);assert.equal(empty.items[0].riskLevel,null);
 }
 const detail=await invoke('get_vendor_monitoring_bundle',users.a,['V-1']);assert.deepEqual(detail.transactions.map(t=>t.id),['10-alert','20-case','30-both']);assert.deepEqual(new Set(detail.risk_history.map(t=>t.transaction_id)),new Set(['10-alert','20-case','30-both']));
});
test('Dashboard categories and totals scoped; detailed analytics gated in SQL',async()=>{
 const result=await invoke('get_dashboard_summary',users.a);assert.equal(result.total_transactions,3);assert.equal(result.transactions_evaluated,3);assert.equal(result.high_risk_transactions,1);assert.equal(result.dataset,undefined);
 assert.equal((await invoke('get_dashboard_summary',users.empty)).total_transactions,0);const categories=await invoke('get_dashboard_categories',users.a);assert.equal(categories.total_transactions,3);assert.equal(categories.scope,'ASSIGNED');assert.equal(categories.items.some(c=>c.category==='Secret'),false);
 await assert.rejects(invoke('get_authoritative_analytics',users.a,[30]),/Assignment-scoped analytics unavailable/);
});
test('Admin and Supervisor summary/category/vendor RPC parity against pre-migration responses',async()=>{
 for(const who of ['admin','supervisor']) for(const [i,[name,args]] of publicReads.entries()) assert.deepEqual(stable(await invoke(name,users[who],args)),baseline[who][i],`${who}: ${name}`);
 for(const who of ['admin','supervisor']) assert.equal(await scalar("select public.can_read_application_transaction($1,'00-secret')",[users[who]]),true);
});
test('privileged helpers and storage remain unavailable to browser database roles',async()=>{
 for(const role of ['anon','authenticated']) {
  for(const fn of ['auditor_transaction_ids(uuid)','auditor_transaction_rows(uuid,boolean,boolean)','read_auditor_transactions(uuid,boolean,text,integer,integer,text,text,text,text,text,boolean,boolean)']) assert.equal(await scalar("select has_function_privilege($1,$2,'EXECUTE')",[role,`public.${fn}`]),false);
  for(const table of ['transactions','application_transactions','application_transaction_details','alert_assignments','audit_cases']) assert.equal(await scalar("select has_table_privilege($1,$2,'SELECT')",[role,`public.${table}`]),false);
 }
});
test('missing assignment history does not make a transaction-sourced case trustworthy',async()=>{
 await db.query(`insert into public.audit_cases(title,description,priority,source_type,source_id,transaction_id,team_id,assigned_to,created_by,sla_target_hours,sla_due_at)
 values('missing provenance','local','MEDIUM','TRANSACTION','00-secret','00-secret',$1,$2,$3,24,clock_timestamp()+interval '1 day')`,[team,users.a,users.admin]);
 assert.equal((await read(users.a,{id:'00-secret'})).total,0);
});
test('category truncation is derived from assigned rows only',async()=>{
 for(let i=0;i<61;i++) {
  const id=`category-${i}`;
  await db.query("insert into public.transactions(id,category,completeness_status) values($1,$2,'PARTIAL')",[id,`Extra ${String(i).padStart(2,'0')}`]);
  await alert(id,users.a);
 }
 const options=await read(users.a,{options:true});assert.equal(options.categories.length,60);assert.equal(options.categories_truncated,true);assert.equal(options.categories.includes('Secret'),false);
 assert.equal((await read(users.empty,{options:true})).categories_truncated,false);
});
test('the identical registered app session loses access after committed grant removal',async()=>{
 const hash='f'.repeat(64);
 await scalar("select public.start_app_session($1,$2,clock_timestamp()+interval '1 day')",[users.a,hash]);
 const sessionRead=async()=>read((await scalar('select public.check_app_session($1)',[hash])).id,{id:'10-alert'});
 assert.equal((await sessionRead()).total,1);
 // Commit the session and remove the grant in a separate committed statement.
 // The subsequent request uses the identical session hash, not a new login.
 await db.exec('commit');isolated=false;
 try {
   await scalar("select public.record_alert_assignment($1,'AL-10-alert','UNASSIGNED',null,null)",[users.admin]);
   assert.equal((await sessionRead()).total,0);
 } finally {
   await scalar("select public.record_alert_assignment($1,'AL-10-alert','ASSIGNED',$2,null)",[users.admin,users.a]);
   await db.exec('begin');isolated=true;
 }
});
test('representative EXPLAIN ANALYZE plans are inspected; no speculative indexes',async()=>{
 await db.exec(`insert into public.transactions(id,transaction_timestamp,amount,completeness_status) select 'scale-'||i,clock_timestamp(),1,'PARTIAL' from generate_series(1,50000)i;
 insert into public.alerts(id,transaction_id,severity,title,description,reason,risk_score,risk_scoring_version,request_received_at)
 select 'AL-scale-'||i,'scale-'||i,'HIGH','local','local','local',88,'1.0.0',clock_timestamp() from generate_series(1,50000)i;`);
 await db.query("insert into public.alert_assignments(alert_id,team_id,assignee_id,status,updated_by) select 'AL-scale-'||i,$1,$2,'ASSIGNED',$3 from generate_series(1,50000)i",[team,users.b,users.admin]);
 await db.query(`insert into public.audit_cases(title,description,priority,source_type,source_id,transaction_id,team_id,assigned_to,created_by,sla_target_hours,sla_due_at)
 select 'scale case','local','MEDIUM','TRANSACTION','scale-'||i,'scale-'||i,$1,$2,$3,24,clock_timestamp()+interval '1 day' from generate_series(1,5000)i`,[team,users.b,users.admin]);
 await db.query(`insert into public.case_assignment_history(case_id,assignee_id,team_id,actor_id,actor_name,actor_role,action)
 select id,$1,$2,$3,'local','ADMIN','ASSIGNED' from public.audit_cases where source_id like 'scale-%'`,[users.b,team,users.admin]);
 assert.equal((await read(users.a,{size:1})).total,3);
 await db.exec('analyze public.alert_assignments;analyze public.audit_cases;analyze public.case_assignment_history;analyze public.transactions');
 for(const [name,sql] of [['alert_grants',"select a.transaction_id from public.alert_assignments aa join public.alerts a on a.id=aa.alert_id where aa.status='ASSIGNED' and aa.assignee_id=$1"],['case_grants',"select c.transaction_id from public.audit_cases c left join lateral(select h.assignee_id,h.actor_role from public.case_assignment_history h where h.case_id=c.id order by h.created_at desc,h.id desc limit 1) h on true where c.assigned_to=$1 and (c.source_type='ALERT' or h.assignee_id=c.assigned_to and h.actor_role in ('ADMIN','SUPERVISOR'))"],['scoped_page','select public.read_auditor_transactions($1,true,null,1,1)']]) {
  const plan=(await db.query('explain (analyze,buffers,format json) '+sql,[users.a])).rows[0]['QUERY PLAN'][0];assert.ok(plan['Execution Time']<1000);console.log('Local query plan',name,JSON.stringify(plan));
 }
});
