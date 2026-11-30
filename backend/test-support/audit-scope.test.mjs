// EXPO Phase 9: analytics/dashboard population consistency and explicit
// Admin/Supervisor audit-scope assignments (TRANSACTION, VENDOR, CATEGORY).
import {test,after,beforeEach,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';

const db=new PGlite({extensions:{pgcrypto}});after(()=>db.close());
await db.exec("create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}'::jsonb)");
const directory=new URL('../migrations/',import.meta.url);
const PHASE3='20261130220000_auditor_transaction_visibility.sql',RESTORE='20261201090000_restore_dataset_aware_analytics.sql',SCOPE='20261201091000_audit_scope_assignments.sql';
const names=(await readdir(directory)).filter(n=>n.endsWith('.sql')).sort();
for(const name of names.filter(n=>n<PHASE3)) await db.exec(await readFile(new URL(name,directory),'utf8'));
const apply=async(name)=>db.exec(await readFile(new URL(name,directory),'utf8'));

let isolated=false;
const scalar=async(sql,args=[])=>{
 if(isolated) await db.exec('savepoint q');
 try { const value=Object.values((await db.query(sql,args)).rows[0])[0];if(isolated) await db.exec('release savepoint q');return value; }
 catch(error) { if(isolated) await db.exec('rollback to savepoint q;release savepoint q');throw error; }
};
const users={};
for(const [i,name,role] of [[1,'admin','ADMIN'],[2,'supervisor','SUPERVISOR'],[3,'ali','AUDITOR'],[4,'bea','AUDITOR'],[5,'outsider','AUDITOR'],[6,'otherSupervisor','SUPERVISOR']]) {
 const id=`20000000-0000-4000-8000-${String(i).padStart(12,'0')}`;users[name]=id;
 await db.query('insert into auth.users(id,email) values($1,$2)',[id,`${name.toLowerCase()}@example.test`]);
 await db.query("update public.user_profiles set name=$2,role=$3,account_status='ACTIVE' where id=$1",[id,name,role]);
}
const team=await scalar("insert into public.audit_teams(name,supervisor_id,created_by) values('Team one',$1,$2) returning id",[users.supervisor,users.admin]);
const otherTeam=await scalar("insert into public.audit_teams(name,supervisor_id,created_by) values('Team two',$1,$2) returning id",[users.otherSupervisor,users.admin]);
for(const name of ['ali','bea']) await db.query('insert into public.audit_team_memberships(user_id,team_id,added_by) values($1,$2,$3)',[users[name],team,users.admin]);
await db.query('insert into public.audit_team_memberships(user_id,team_id,added_by) values($1,$2,$3)',[users.outsider,otherTeam,users.admin]);

// Legacy dataset row (archived after activation) shares a category with the active dataset.
await db.exec("insert into public.transactions(id,amount,category,vendor_id,vendor_name,completeness_status) values('legacy-office',5,'Office Supplies','V-3','Vendor A','PARTIAL')");
const fixture=[
 ['10-alert','V-1','Vendor One','Travel',100,0,0,5000,2000],
 ['20-direct','V-2','Vendor Two','Travel',200,6,4000,10000,6400],
 ['30-vendor','V-3','Vendor A','Travel',300,30,8000,10000,8800],
 ['31-both','V-3','Vendor A','Office Supplies',400,0,0,5000,2000],
 ['40-category','V-2','Vendor Two','Office Supplies',500,6,4000,10000,6400],
 ['50-secret','V-2','Vendor Two','Secret',600,30,8000,10000,8800],
 ['60-colleague','V-1','Vendor One','Equipment',700,0,0,5000,2000],
];
const amount=fixture.reduce((sum,row)=>sum+row[4],0);
const dataset=await scalar(`insert into public.primary_datasets(dataset_key,label,source_schema,currency,expected_rows,expected_amount,expected_vendors,source_sha256,model_version,model_sha256,model_bucket,model_object,model_threshold,scored_at,provenance)
 values('expo-scope','Scope fixture','PAYMENTS_SIMULATION_WORKBOOK','USD',$1,$2,3,repeat('b',64),'payments-primary-no-calendar-1.0.0',repeat('a',64),'private-models','local.joblib',99.51,clock_timestamp(),'{"registry_basis":"SIMULATION_WORKBOOK"}') returning id`,[fixture.length,amount]);
for(const [vendor,name] of [['V-1','Vendor One'],['V-2','Vendor Two'],['V-3','Vendor A']]) await db.query("insert into public.approved_vendors(dataset_id,vendor_id,vendor_name,source_reference) values($1,$2,$3,'fixture')",[dataset,vendor,name]);
const rows=fixture.map(([id,vendor_id,vendor_name,category,amount,mask,rule,ai,risk],i)=>({id,source_row:i+2,transaction_timestamp:`2026-11-${28-i}T12:00:00Z`,amount,category,vendor_id,vendor_name,invoice_number:`INV-${i}`,currency:'USD',created_by:'a',approved_by:'b',approver_role:'SUPERVISOR',approval_limit:1000,completeness_status:'COMPLETE',missing_fields:[],primary_rule_mask:mask,primary_rule_scaled:rule,primary_ai_scaled:ai,primary_risk_scaled:risk,primary_duplicate_count:1,primary_window_count:0,primary_window_total:amount,primary_raw_severity:0.6}));
await scalar('select public.import_primary_payment_batch($1::smallint,0,$2::jsonb)',[dataset,JSON.stringify(rows)]);
await scalar('select public.seal_primary_dataset($1::smallint)',[dataset]);
await scalar('select public.activate_primary_dataset($1::smallint,0::smallint)',[dataset]);
// One interactive (live) transaction in the active dataset, as live processing creates.
await db.query("insert into public.transactions(id,dataset_id,amount,currency,category,vendor_id,vendor_name,completeness_status) values('manual-office',$1,42,'USD','Office Supplies','V-3','Vendor A','PARTIAL')",[dataset]);
const vendorRef=async(vendor)=>String(await scalar('select id from public.approved_vendors where dataset_id=$1 and vendor_id=$2',[dataset,vendor]));

async function alert(id,assignee) {
 await db.query("insert into public.alerts(id,transaction_id,severity,title,description,reason,risk_score,risk_scoring_version,request_received_at) values($1,$2,'HIGH','Alert','Description','Reason',88,'1.0.0',clock_timestamp())",[`AL-${id}`,id]);
 if(assignee) await scalar("select public.record_alert_assignment($1,$2,'ASSIGNED',$3,null)",[users.admin,`AL-${id}`,assignee]);
}
await alert('10-alert',users.ali);await alert('60-colleague',users.bea);await alert('50-secret',null);

// A closed case on the archived legacy transaction: outside the active Dashboard population.
await db.query(`insert into public.audit_cases(title,description,priority,source_type,source_id,transaction_id,team_id,assigned_to,created_by,sla_target_hours,sla_due_at,status,closed_at,closure_decision,resolution_outcome)
 values('Archived case','local','MEDIUM','TRANSACTION','legacy-office','legacy-office',$1,$2,$2,24,clock_timestamp()+interval '1 day','CLOSED',clock_timestamp(),'APPROVED','FALSE_POSITIVE')`,[team,users.admin]);
const invoke=(name,actor,args=[])=>scalar(`select public.${name}(${[actor,...args].map((_,i)=>'$'+(i+1)).join(',')})`,[actor,...args]);
const strip=(value)=>JSON.parse(JSON.stringify(value,(k,v)=>k==='generated_at'?undefined:v));
const analytics={};
for(const who of ['admin','supervisor']) analytics[who]=await invoke('get_authoritative_analytics',users[who],[30]);
const dashboardBefore={};for(const who of ['admin','supervisor']) dashboardBefore[who]=strip(await invoke('get_dashboard_summary',users[who]));

await apply(PHASE3);
const phase3={};for(const who of ['admin','supervisor']) phase3[who]=await invoke('get_authoritative_analytics',users[who],[30]);
const phase3Definition=await scalar("select pg_get_functiondef('public.get_authoritative_analytics(uuid,integer)'::regprocedure)");
await apply(RESTORE);
const restored={};for(const who of ['admin','supervisor']) restored[who]=await invoke('get_authoritative_analytics',users[who],[30]);
const parity=[['get_dashboard_summary',[]],['get_dashboard_categories',[]],['list_vendor_monitoring',[1,25,null]],['get_vendor_monitoring_bundle',['V-3']]];
const baseline={};for(const who of ['admin','supervisor']) baseline[who]=await Promise.all(parity.map(async([name,args])=>strip(await invoke(name,users[who],args))));
await apply(SCOPE);

beforeEach(async()=>{await db.exec('begin');isolated=true;});afterEach(async()=>{isolated=false;await db.exec('rollback');});
const read=(actor=users.ali,o={})=>scalar('select public.read_auditor_transactions($1,true,$2,$3,$4,$5,$6,$7,$8,$9,false,$10)',[actor,o.id??null,o.page??1,o.size??25,o.search??null,o.sort??'newest',o.risk??null,o.rule??null,o.category??null,o.options??false]);
const ids=(result)=>result.items.map((row)=>row.id).sort();
const assign=(actor,auditor,type,target)=>invoke('assign_audit_scope',actor,[auditor,type,target]);
const revoke=(actor,id)=>invoke('revoke_audit_scope',actor,[id]);
async function aliScope(actor=users.admin) {
 return {
  vendor:await assign(actor,users.ali,'VENDOR',await vendorRef('V-3')),
  category:await assign(actor,users.ali,'CATEGORY','Office Supplies'),
  direct:await assign(actor,users.ali,'TRANSACTION','20-direct'),
 };
}

test('Phase 3 replaced the dataset-aware analytics body; the forward migration restores it exactly',()=>{
 assert.equal(phase3Definition.includes('get_legacy_dataset_analytics'),false,'Phase 3 body is the legacy (non-wrapper) implementation');
 for(const who of ['admin','supervisor']) assert.deepEqual(restored[who],analytics[who],`${who}: restored analytics equal the pre-Phase 3 dataset-aware result`);
 const closures=(result)=>result.risk_trends.reduce((sum,day)=>sum+day.false_positives,0);
 for(const who of ['admin','supervisor']) {
  // Phase 3 counted a closure on an archived transaction outside the active Dashboard population.
  assert.equal(closures(phase3[who]),1,`${who}: Phase 3 counts the archived-dataset closure`);
  assert.equal(closures(restored[who]),0,`${who}: restored analytics count only the active population`);
 }
});
test('Dashboard and Analytics describe the same authorized Admin/Supervisor population',async()=>{
 for(const who of ['admin','supervisor']) {
  const summary=await invoke('get_dashboard_summary',users[who]);const result=await invoke('get_authoritative_analytics',users[who],[30]);
  assert.equal(result.coverage.total_transactions,summary.total_transactions,`${who}: total`);
  assert.equal(summary.total_transactions,fixture.length+1,'bulk rows plus the interactive transaction');
  // Dashboard "evaluated" counts risk-scored rows; Analytics counts rule-evaluated rows. Both include every bulk row.
  assert.ok(result.coverage.evaluated_transactions>=fixture.length&&summary.transactions_evaluated>=fixture.length);
 }
 await assert.rejects(invoke('get_authoritative_analytics',users.ali,[30]),/Assignment-scoped analytics unavailable/);
});
test('Admin/Supervisor summary, categories and vendor reads are unchanged by the scope migration',async()=>{
 for(const who of ['admin','supervisor']) for(const [i,[name,args]] of parity.entries()) assert.deepEqual(strip(await invoke(name,users[who],args)),baseline[who][i],`${who}: ${name}`);
 for(const who of ['admin','supervisor']) assert.deepEqual(strip(await invoke('get_dashboard_summary',users[who])),strip(dashboardBefore[who]));
});
test('Auditor visibility is the distinct union of alert, direct, vendor and category grants',async()=>{
 assert.deepEqual(ids(await read()),['10-alert']);
 await aliScope();
 const result=await read();
 // 31-both matches the vendor and category grants and appears once. The archived legacy row with the same category is excluded.
 assert.deepEqual(ids(result),['10-alert','20-direct','30-vendor','31-both','40-category','manual-office']);
 assert.equal(result.total,6);
 assert.deepEqual(ids(await read(users.bea)),['60-colleague']);
 assert.deepEqual(await read(users.outsider),{items:[],total:0});
});
test('scope precedes search, filters, count, sort and pagination',async()=>{
 await aliScope();
 assert.deepEqual(await read(users.ali,{page:9,size:2}),{items:[],total:6});
 const pages=[];for(let page=1;page<=3;page++) { const r=await read(users.ali,{page,size:2});assert.equal(r.total,6);pages.push(...r.items.map((x)=>x.id)); }
 assert.equal(new Set(pages).size,6);
 assert.equal((await read(users.ali,{search:'Vendor Two'})).total,2);
 assert.equal((await read(users.ali,{search:'secret'})).total,0);
 assert.deepEqual(ids(await read(users.ali,{category:'Office Supplies'})),['31-both','40-category','manual-office']);
 assert.equal((await read(users.ali,{category:'Secret'})).total,0);
 assert.deepEqual((await read(users.ali,{options:true})).categories,['Office Supplies','Travel']);
 assert.deepEqual((await read(users.ali,{sort:'highest-amount'})).items.map((x)=>x.id),['40-category','31-both','30-vendor','20-direct','10-alert','manual-office']);
});
test('direct detail and review history: unauthorized equals unknown; grants open detail',async()=>{
 assert.deepEqual(await read(users.ali,{id:'50-secret'}),await read(users.ali,{id:'does-not-exist'}));
 assert.equal(await scalar("select public.can_read_application_transaction($1,'40-category')",[users.ali]),false);
 await assert.rejects(invoke('list_scoped_review_records',users.ali,['TRANSACTION','40-category',1,25]),/Review target not found/);
 await aliScope();
 assert.equal((await read(users.ali,{id:'40-category'})).total,1);
 assert.equal(await scalar("select public.can_read_application_transaction($1,'40-category')",[users.ali]),true);
 assert.equal((await invoke('list_scoped_review_records',users.ali,['TRANSACTION','40-category',1,25])).total,0);
 assert.equal((await read(users.ali,{id:'50-secret'})).total,0);
});
test('Auditor Dashboard and vendor transaction-derived metrics use the same union',async()=>{
 await aliScope();
 const summary=await invoke('get_dashboard_summary',users.ali);
 assert.equal(summary.total_transactions,6);assert.equal(summary.dataset,undefined);
 const categories=await invoke('get_dashboard_categories',users.ali);
 assert.equal(categories.scope,'ASSIGNED');assert.equal(categories.total_transactions,6);
 assert.equal(categories.items.some((item)=>item.category==='Secret'),false);
 const vendors=await invoke('list_vendor_monitoring',users.ali,[1,25,null]);
 const count=(name)=>vendors.items.find((v)=>v.name===name).transactionCount;
 assert.equal(count('Vendor A'),3);assert.equal(count('Vendor Two'),2);assert.equal(count('Vendor One'),1);
 const bundle=await invoke('get_vendor_monitoring_bundle',users.ali,['V-2']);
 assert.deepEqual(bundle.transactions.map((t)=>t.id).sort(),['20-direct','40-category']);
});
test('revocation removes access on the next request unless another grant remains',async()=>{
 const scope=await aliScope();
 await revoke(users.admin,scope.vendor.id);
 // 31-both and manual-office stay through the category grant; 30-vendor disappears.
 assert.deepEqual(ids(await read()),['10-alert','20-direct','31-both','40-category','manual-office']);
 await revoke(users.admin,scope.category.id);
 assert.deepEqual(ids(await read()),['10-alert','20-direct']);
 await revoke(users.supervisor,scope.direct.id);
 assert.deepEqual(ids(await read()),['10-alert']);
 assert.equal((await read(users.ali,{id:'20-direct'})).total,0);
 assert.equal((await invoke('list_audit_scope_assignments',users.admin,[users.ali])).items.length,0);
 await assert.rejects(revoke(users.admin,scope.direct.id),/already revoked/);
 // Re-assigning after revocation creates a new active grant; history is kept.
 await assign(users.admin,users.ali,'TRANSACTION','20-direct');
 assert.equal(await scalar('select count(*)::int from public.audit_scope_assignments where auditor_id=$1',[users.ali]),4);
});
test('committed revocation is visible to the same registered session on its next request',async()=>{
 // Committed state (audit events are append-only); uses Bea so other tests keep Ali's clean history.
 const hash='e'.repeat(64);
 await scalar("select public.start_app_session($1,$2,clock_timestamp()+interval '1 day')",[users.bea,hash]);
 const sessionRead=async()=>read((await scalar('select public.check_app_session($1)',[hash])).id,{id:'40-category'});
 await db.exec('commit');isolated=false;
 try {
  assert.equal((await sessionRead()).total,0);
  const created=await assign(users.admin,users.bea,'CATEGORY','Office Supplies');
  assert.equal((await sessionRead()).total,1);
  await revoke(users.admin,created.id);
  assert.equal((await sessionRead()).total,0);
 } finally { await db.exec('begin');isolated=true; }
});
test('Supervisor manages only Auditors in the supervised active team; Admin manages any active Auditor',async()=>{
 await assign(users.supervisor,users.ali,'CATEGORY','Travel');
 await assert.rejects(assign(users.supervisor,users.outsider,'CATEGORY','Travel'),/Cross-team audit scope management denied/);
 await assert.rejects(assign(users.otherSupervisor,users.ali,'CATEGORY','Travel'),/Cross-team/);
 const adminGrant=await assign(users.admin,users.outsider,'TRANSACTION','50-secret');
 await assert.rejects(revoke(users.supervisor,adminGrant.id),/Cross-team/);
 await assert.rejects(invoke('list_audit_scope_assignments',users.supervisor,[users.outsider]),/Cross-team/);
 assert.deepEqual(ids(await read(users.outsider)),['50-secret']);
 // Managers cannot be assignment targets; Auditors cannot manage scope.
 await assert.rejects(assign(users.admin,users.supervisor,'CATEGORY','Travel'),/Active Auditor required/);
 await assert.rejects(assign(users.ali,users.ali,'CATEGORY','Travel'),/management denied/);
 await assert.rejects(assign(users.ali,users.bea,'CATEGORY','Travel'),/management denied/);
 await assert.rejects(invoke('search_audit_scope_targets',users.ali,['VENDOR','Vendor',20]),/management denied/);
 await assert.rejects(revoke(users.ali,adminGrant.id),/management denied/);
 await assert.rejects(invoke('list_audit_scope_assignments',users.ali,[users.bea]),/management denied/);
 // An Auditor may read only their own scope, without management rights.
 const own=await invoke('list_audit_scope_assignments',users.ali,[users.ali]);
 assert.equal(own.can_manage,false);assert.equal(own.items.length,1);assert.equal(own.items[0].target.label,'Travel');
});
test('targets are referenced records; duplicates conflict; invalid input is rejected',async()=>{
 await assert.rejects(assign(users.admin,users.ali,'TRANSACTION','unknown'),/Transaction not found/);
 await assert.rejects(assign(users.admin,users.ali,'VENDOR','Vendor A'),/Vendor not found/);
 await assert.rejects(assign(users.admin,users.ali,'VENDOR','999999'),/Vendor not found/);
 await assert.rejects(assign(users.admin,users.ali,'CATEGORY','Not a category'),/Category not found/);
 await assert.rejects(assign(users.admin,users.ali,'DEPARTMENT','Travel'),/Invalid audit scope/);
 await assert.rejects(assign(users.admin,users.ali,'CATEGORY',' '),/Invalid audit scope/);
 await assign(users.admin,users.ali,'CATEGORY','Travel');
 await assert.rejects(assign(users.supervisor,users.ali,'CATEGORY','Travel'),/already assigned/);
 await assert.rejects(scalar("update public.audit_scope_assignments set category='Secret' where auditor_id=$1 returning id",[users.ali]),/only be revoked once/);
 const legacyVendor=await scalar("insert into public.approved_vendors(dataset_id,vendor_id,vendor_name,source_reference) values(0,'L-1','Legacy','fixture') returning id::text");
 await assert.rejects(assign(users.admin,users.ali,'VENDOR',legacyVendor),/Vendor not found/,'inactive-dataset vendors are not assignable');
});
test('labels, audit events, team attribution and auditor notification are recorded',async()=>{
 const grant=await assign(users.supervisor,users.ali,'VENDOR',await vendorRef('V-3'));
 assert.equal(grant.target.label,'Vendor A');assert.equal(grant.target.vendor_id,'V-3');assert.equal(grant.assigned_by_name,'supervisor');
 const event=(await db.query("select actor_role,action,details from public.audit_events where resource_type='AUDIT_SCOPE' and resource_id=$1",[grant.id])).rows[0];
 assert.equal(event.action,'AUDIT_SCOPE_ASSIGNED');assert.equal(event.details.team_id,team);assert.equal(event.details.scope_type,'VENDOR');
 assert.equal(await scalar("select count(*)::int from public.user_notifications where recipient_id=$1 and resource_type='AUDIT_SCOPE' and resource_id=$2",[users.ali,grant.id]),1);
 await revoke(users.supervisor,grant.id);
 assert.equal(await scalar("select count(*)::int from public.audit_events where resource_id=$1 and action='AUDIT_SCOPE_REVOKED'",[grant.id]),1);
 const search=await invoke('search_audit_scope_targets',users.supervisor,['CATEGORY','office',20]);
 assert.deepEqual(search.items.map((x)=>[x.label,x.transactions]),[['Office Supplies',3]]);
 const vendors=await invoke('search_audit_scope_targets',users.admin,['VENDOR','vendor',2]);
 assert.equal(vendors.items.length,2);assert.equal(vendors.truncated,true);
 const transactions=await invoke('search_audit_scope_targets',users.admin,['TRANSACTION','legacy',20]);
 assert.equal(transactions.items.length,0,'search covers the active dataset only');
});
test('identity switching: disabled or promoted Auditors cannot use stored grants',async()=>{
 await aliScope();
 await db.query("update public.user_profiles set account_status='DISABLED' where id=$1",[users.ali]);
 await assert.rejects(read(),/Active Auditor/);
 await assert.rejects(assign(users.admin,users.ali,'CATEGORY','Travel'),/Active Auditor required/);
 await db.query("update public.user_profiles set account_status='ACTIVE',role='SUPERVISOR' where id=$1",[users.ali]);
 await assert.rejects(read(),/Active Auditor/);
 // Bea is unaffected by Ali's grants.
 assert.deepEqual(ids(await read(users.bea)),['60-colleague']);
});
test('storage and RPCs remain unavailable to browser database roles',async()=>{
 for(const role of ['anon','authenticated']) {
  assert.equal(await scalar("select has_table_privilege($1,'public.audit_scope_assignments','SELECT')",[role]),false);
  for(const fn of ['assign_audit_scope(uuid,uuid,text,text)','revoke_audit_scope(uuid,uuid)','list_audit_scope_assignments(uuid,uuid)','search_audit_scope_targets(uuid,text,text,integer)','auditor_transaction_ids(uuid)','audit_scope_manager_team(uuid,uuid)'])
   assert.equal(await scalar("select has_function_privilege($1,$2,'EXECUTE')",[role,`public.${fn}`]),false,`${role}: ${fn}`);
 }
 assert.equal(await scalar("select relrowsecurity from pg_class where oid='public.audit_scope_assignments'::regclass"),true);
});
test('category and vendor grants stay bounded at scale (EXPLAIN ANALYZE inspected)',async()=>{
 // Sealed Payments evidence rejects new compact rows, so scale uses interactive (live-style) rows in the active dataset.
 await db.query(`insert into public.transactions(id,dataset_id,transaction_timestamp,amount,currency,category,vendor_id,vendor_name,completeness_status)
  select 'scale-'||i,$1,clock_timestamp(),1,'USD',case when i%4=0 then 'Office Supplies' else 'Bulk '||(i%50) end,'V-'||(1+i%3),'Vendor','PARTIAL' from generate_series(1,40000)i`,[dataset]);
 await db.exec('analyze public.transactions;analyze public.audit_scope_assignments');
 await aliScope();
 const started=performance.now();const page=await read(users.ali,{size:25});const elapsed=performance.now()-started;
 assert.equal(page.total,20006,"10,000 category rows + 13,333 vendor rows - 3,333 overlap + fixture");assert.equal(page.items.length,25);
 const plan=(await db.query('explain (analyze,format json) select count(*) from public.auditor_transaction_ids($1)',[users.ali])).rows[0]['QUERY PLAN'][0];
 console.log('Scoped page ms',elapsed.toFixed(1),'grant ids ms',plan['Execution Time']);
 assert.ok(elapsed<5000);
 const vendorStarted=performance.now();await invoke('list_vendor_monitoring',users.ali,[1,25,null]);
 console.log('Scoped vendor page ms',(performance.now()-vendorStarted).toFixed(1));
});
