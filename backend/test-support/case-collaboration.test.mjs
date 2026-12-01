// EXPO: case collaborators, case-message notifications, Auditor risk warnings.
import {test,after,beforeEach,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';

const db=new PGlite({extensions:{pgcrypto}});after(()=>db.close());
await db.exec("create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}'::jsonb)");
const directory=new URL('../migrations/',import.meta.url);
const COLLAB='20261201130000_case_collaboration.sql';
const names=(await readdir(directory)).filter(n=>n.endsWith('.sql')).sort();
for(const name of names.filter(n=>n<COLLAB)) await db.exec(await readFile(new URL(name,directory),'utf8'));

let isolated=false;
const scalar=async(sql,args=[])=>{
 if(isolated) await db.exec('savepoint q');
 try { const value=Object.values((await db.query(sql,args)).rows[0])[0];if(isolated) await db.exec('release savepoint q');return value; }
 catch(error) { if(isolated) await db.exec('rollback to savepoint q;release savepoint q');throw error; }
};
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const users={};
for(const [i,name,role] of [[1,'admin','ADMIN'],[2,'supervisor','SUPERVISOR'],[3,'ali','AUDITOR'],[4,'bea','AUDITOR'],[5,'outsider','AUDITOR'],[6,'otherSupervisor','SUPERVISOR'],[7,'cal','AUDITOR']]) {
 const id=`30000000-0000-4000-8000-${String(i).padStart(12,'0')}`;users[name]=id;
 await db.query('insert into auth.users(id,email) values($1,$2)',[id,`${name.toLowerCase()}@example.test`]);
 await db.query("update public.user_profiles set name=$2,role=$3,account_status='ACTIVE' where id=$1",[id,name,role]);
}
const team=await scalar("insert into public.audit_teams(name,supervisor_id,created_by) values('Team one',$1,$2) returning id",[users.supervisor,users.admin]);
const otherTeam=await scalar("insert into public.audit_teams(name,supervisor_id,created_by) values('Team two',$1,$2) returning id",[users.otherSupervisor,users.admin]);
for(const name of ['ali','bea','cal']) await db.query('insert into public.audit_team_memberships(user_id,team_id,added_by) values($1,$2,$3)',[users[name],team,users.admin]);
await db.query('insert into public.audit_team_memberships(user_id,team_id,added_by) values($1,$2,$3)',[users.outsider,otherTeam,users.admin]);

const fixture=[
 ['10-case','V-1','Vendor One',100],['20-other','V-2','Vendor Two',200],['30-vendor','V-3','Vendor A',300],['31-vendor','V-3','Vendor A',400],
 ['40-low','V-2','Vendor Two',500],['50-closed','V-1','Vendor One',600],
];
const amount=fixture.reduce((sum,row)=>sum+row[3],0);
const dataset=await scalar(`insert into public.primary_datasets(dataset_key,label,source_schema,currency,expected_rows,expected_amount,expected_vendors,source_sha256,model_version,model_sha256,model_bucket,model_object,model_threshold,scored_at,provenance)
 values('expo-collab','Collab fixture','PAYMENTS_SIMULATION_WORKBOOK','USD',$1,$2,3,repeat('b',64),'payments-primary-no-calendar-1.0.0',repeat('a',64),'private-models','local.joblib',99.51,clock_timestamp(),'{"registry_basis":"SIMULATION_WORKBOOK"}') returning id`,[fixture.length,amount]);
for(const [vendor,name] of [['V-1','Vendor One'],['V-2','Vendor Two'],['V-3','Vendor A']]) await db.query("insert into public.approved_vendors(dataset_id,vendor_id,vendor_name,source_reference) values($1,$2,$3,'fixture')",[dataset,vendor,name]);
const batch=fixture.map(([id,vendor_id,vendor_name,amt],i)=>({id,source_row:i+2,transaction_timestamp:`2026-11-${28-i}T12:00:00Z`,amount:amt,category:null,vendor_id,vendor_name,invoice_number:`INV-${i}`,currency:'USD',created_by:'a',approved_by:'b',approver_role:'SUPERVISOR',approval_limit:1000,completeness_status:'COMPLETE',missing_fields:[],primary_rule_mask:0,primary_rule_scaled:0,primary_ai_scaled:5000,primary_risk_scaled:2000,primary_duplicate_count:1,primary_window_count:0,primary_window_total:amt,primary_raw_severity:0.6}));
await scalar('select public.import_primary_payment_batch($1::smallint,0,$2::jsonb)',[dataset,JSON.stringify(batch)]);
await scalar('select public.seal_primary_dataset($1::smallint)',[dataset]);
await scalar('select public.activate_primary_dataset($1::smallint,0::smallint)',[dataset]);
const vendorRef=async(vendor)=>String(await scalar('select id from public.approved_vendors where dataset_id=$1 and vendor_id=$2',[dataset,vendor]));
const invoke=(name,actor,args=[])=>scalar(`select public.${name}(${[actor,...args].map((_,i)=>'$'+(i+1)).join(',')})`,[actor,...args]);
const newAlert=(id,tx,severity='MEDIUM')=>db.query("insert into public.alerts(id,transaction_id,severity,title,description,reason,risk_score,risk_scoring_version,request_received_at) values($1,$2,$3,'Alert','Description','Reason',60,'1.0.0',clock_timestamp())",[id,tx,severity]);

// Cases created through the real workflow before the migration.
const caseId=(await invoke('create_case',users.supervisor,['TRANSACTION','10-case','Vendor review','Check vendor one','MEDIUM',null,users.ali])).id;
const closedCase=(await invoke('create_case',users.supervisor,['TRANSACTION','50-closed','Closed review','Closed','LOW',null,users.ali])).id;
await invoke('update_case_status',users.ali,[closedCase,'RESOLVED',null]);
await invoke('request_case_closure',users.ali,[closedCase,'NO_ISSUE_FOUND','Done',null]);
await invoke('decide_case_closure',users.supervisor,[closedCase,true,null]);
const strip=(value)=>JSON.parse(JSON.stringify(value,(k,v)=>['viewer_is_collaborator','collaborator_count'].includes(k)?undefined:v));
const before={};for(const who of ['admin','supervisor','ali','bea','otherSupervisor']) before[who]=await invoke('list_cases',users[who],[1,25,null,null,null]);
const beforeAccess=await rows('select u.id,c.id case_id,public.can_access_case(u.id,c.id) ok from public.user_profiles u cross join public.audit_cases c order by 1,2');
const beforeTx={};for(const who of ['ali','bea','cal','outsider']) beforeTx[who]=(await rows('select transaction_id from public.auditor_transaction_ids($1) order by 1',[users[who]])).map(r=>r.transaction_id);
await db.exec(await readFile(new URL(COLLAB,directory),'utf8'));

beforeEach(async()=>{await db.exec('begin');isolated=true;});afterEach(async()=>{isolated=false;await db.exec('rollback');});
const txIds=async(who)=>(await rows('select transaction_id from public.auditor_transaction_ids($1) order by 1',[users[who]])).map(r=>r.transaction_id);
const notices=async(who,type)=>rows('select type,title,resource_type,resource_id,priority from public.user_notifications where recipient_id=$1 and ($2::text is null or type=$2) order by created_at,id',[users[who],type??null]);
const caseIds=async(who)=>(await invoke('list_cases',users[who],[1,25,null,null,null])).items.map(i=>i.id).sort();

test('existing access, case lists and Auditor transaction grants are unchanged until a collaborator is added',async()=>{
 for(const who of Object.keys(before)) assert.deepEqual(strip(await invoke('list_cases',users[who],[1,25,null,null,null])),strip(before[who]),who);
 assert.deepEqual(await rows('select u.id,c.id case_id,public.can_access_case(u.id,c.id) ok from public.user_profiles u cross join public.audit_cases c order by 1,2'),beforeAccess);
 for(const who of Object.keys(beforeTx)) assert.deepEqual(await txIds(who),beforeTx[who],who);
});

test('a team Supervisor adds a same-team Auditor who can then read, discuss and see the case transaction',async()=>{
 assert.equal(await scalar('select public.can_access_case($1,$2)',[users.bea,caseId]),false);
 await assert.rejects(invoke('get_case_bundle',users.bea,[caseId]),/Case access denied/);
 const added=await invoke('add_case_participant',users.supervisor,[caseId,users.bea]);
 assert.equal(added.name,'bea');
 assert.equal(await scalar('select public.can_access_case($1,$2)',[users.bea,caseId]),true);
 assert.ok((await invoke('get_case_bundle',users.bea,[caseId])).case.id===caseId);
 const listed=(await invoke('list_cases',users.bea,[1,25,null,null,null])).items;
 assert.deepEqual(listed.map(i=>[i.id,i.viewer_is_collaborator,i.collaborator_count]),[[caseId,true,1]]);
 assert.deepEqual((await invoke('list_cases',users.ali,[1,25,null,null,null])).items.find(i=>i.id===caseId).viewer_is_collaborator,false);
 assert.ok((await txIds('bea')).includes('10-case'));
 const comment=await invoke('add_case_comment',users.bea,[caseId,'Supporting record checked.']);
 assert.equal(comment.author_role,'AUDITOR');
 const people=await invoke('list_case_participants',users.ali,[caseId]);
 assert.equal(people.assignee.name,'ali');assert.equal(people.supervisor.name,'supervisor');
 assert.deepEqual(people.collaborators.map(c=>c.name),['bea']);
 assert.equal(people.can_manage,false);assert.deepEqual(people.candidates,[]);
 const managed=await invoke('list_case_participants',users.supervisor,[caseId]);
 assert.equal(managed.can_manage,true);assert.deepEqual(managed.candidates.map(c=>c.name),['cal']);
 const actions=await rows("select action from public.case_activity where case_id=$1 and action like 'CASE_PARTICIPANT%'",[caseId]);
 assert.deepEqual(actions.map(a=>a.action),['CASE_PARTICIPANT_ADDED']);
 assert.equal(await scalar("select count(*)::int from public.audit_events where action='CASE_PARTICIPANT_ADDED' and resource_id=$1",[caseId]),1);
 assert.deepEqual((await notices('bea','CASE_ASSIGNED')).map(n=>[n.title,n.resource_type,n.resource_id]),[['Added to a case','CASE',caseId]]);
});

test('collaborators cannot change status, request closure, reassign or manage collaborators',async()=>{
 await invoke('add_case_participant',users.supervisor,[caseId,users.bea]);
 await assert.rejects(invoke('update_case_status',users.bea,[caseId,'INVESTIGATING',null]),/Case transition denied/);
 await assert.rejects(invoke('update_case_status',users.bea,[caseId,'ESCALATED',null]),/Case transition denied/);
 await assert.rejects(invoke('request_case_closure',users.bea,[caseId,'NO_ISSUE_FOUND','x',null]),/Case access denied|resolved/);
 await assert.rejects(invoke('assign_case',users.bea,[caseId,users.bea,null]),/Case assignment denied/);
 await assert.rejects(invoke('add_case_participant',users.bea,[caseId,users.cal]),/Case collaborator management denied/);
 await assert.rejects(invoke('remove_case_participant',users.ali,[caseId,users.bea]),/Case collaborator management denied/);
});

test('cross-team and invalid collaborators are refused',async()=>{
 await assert.rejects(invoke('add_case_participant',users.supervisor,[caseId,users.outsider]),/belong to the case team/);
 await assert.rejects(invoke('add_case_participant',users.otherSupervisor,[caseId,users.outsider]),/Case access denied/);
 await assert.rejects(invoke('add_case_participant',users.supervisor,[caseId,users.otherSupervisor]),/Active Auditor required/);
 await assert.rejects(invoke('add_case_participant',users.supervisor,[caseId,users.ali]),/Assignee is already on the case/);
 await assert.rejects(invoke('add_case_participant',users.supervisor,[closedCase,users.bea]),/Closed case is read-only/);
 await invoke('add_case_participant',users.supervisor,[caseId,users.bea]);
 await assert.rejects(invoke('add_case_participant',users.admin,[caseId,users.bea]),/already on the case/);
 assert.equal(await scalar('select public.can_access_case($1,$2)',[users.outsider,caseId]),false);
 assert.deepEqual(await caseIds('outsider'),[]);
 await assert.rejects(invoke('list_case_participants',users.outsider,[caseId]),/Case access denied/);
 await assert.rejects(invoke('add_case_comment',users.outsider,[caseId,'hi']),/Case access denied/);
});

test('removal and leaving the team end collaborator access immediately',async()=>{
 await invoke('add_case_participant',users.admin,[caseId,users.bea]);
 await invoke('remove_case_participant',users.supervisor,[caseId,users.bea]);
 assert.equal(await scalar('select public.can_access_case($1,$2)',[users.bea,caseId]),false);
 assert.deepEqual(await caseIds('bea'),[]);assert.equal((await txIds('bea')).includes('10-case'),false);
 await assert.rejects(invoke('remove_case_participant',users.supervisor,[caseId,users.bea]),/Collaborator not found/);
 await invoke('add_case_participant',users.supervisor,[caseId,users.bea]);
 await db.query('update public.audit_team_memberships set team_id=$1 where user_id=$2',[otherTeam,users.bea]);
 assert.equal(await scalar('select public.can_access_case($1,$2)',[users.bea,caseId]),false);
 assert.equal((await txIds('bea')).includes('10-case'),false);
 assert.deepEqual((await invoke('list_case_participants',users.supervisor,[caseId])).collaborators,[]);
});

test('participant facts are append-only',async()=>{
 await invoke('add_case_participant',users.supervisor,[caseId,users.bea]);
 await assert.rejects(scalar('delete from public.case_participants returning 1'),/removed once/);
 await assert.rejects(scalar("update public.case_participants set added_at=added_at-interval '1 day' returning 1"),/removed once/);
});

test('a case message notifies the other people on the case only',async()=>{
 await invoke('add_case_participant',users.supervisor,[caseId,users.bea]);
 await invoke('add_case_comment',users.ali,[caseId,'Invoice reviewed.']);
 assert.equal((await notices('ali','CASE_COMMENT_ADDED')).length,0);
 for(const who of ['bea','supervisor']) {
  const [n]=await notices(who,'CASE_COMMENT_ADDED');
  assert.deepEqual([n.title,n.resource_type,n.resource_id,n.priority],['New case message','CASE',caseId,'NORMAL'],who);
 }
 for(const who of ['cal','outsider','otherSupervisor','admin']) assert.equal((await notices(who,'CASE_COMMENT_ADDED')).length,0,who);
 await invoke('add_case_comment',users.supervisor,[caseId,'Please confirm the second approver.']);
 assert.equal((await notices('supervisor','CASE_COMMENT_ADDED')).length,1);
 assert.equal((await notices('ali','CASE_COMMENT_ADDED')).length,1);
});

test('assigning an active MEDIUM or HIGH alert gives the assignee the risk warning notice',async()=>{
 await newAlert('AL-med','20-other','MEDIUM');await newAlert('AL-high','30-vendor','HIGH');await newAlert('AL-low','40-low','LOW');
 await scalar("select public.record_alert_assignment($1,'AL-med','ASSIGNED',$2,null)",[users.supervisor,users.ali]);
 await scalar("select public.record_alert_assignment($1,'AL-high','ASSIGNED',$2,null)",[users.supervisor,users.ali]);
 await scalar("select public.record_alert_assignment($1,'AL-low','ASSIGNED',$2,null)",[users.supervisor,users.ali]);
 const mine=(await notices('ali')).filter(n=>n.resource_type==='ALERT');
 assert.deepEqual(mine.map(n=>[n.resource_id,n.type,n.priority]),[['AL-med','MEDIUM_RISK_ALERT','NORMAL'],['AL-high','HIGH_RISK_ALERT','HIGH'],['AL-low','ALERT_ASSIGNED','NORMAL']]);
 assert.equal(mine[0].title,'Medium-risk alert assigned to you');
 const sup=(await notices('supervisor')).filter(n=>n.type==='ALERT_ASSIGNED').map(n=>n.resource_id).sort();
 assert.deepEqual(sup,['AL-high','AL-low','AL-med']);
 // Reassignment to bea: bea receives the warning; ali keeps only history.
 await scalar("select public.record_alert_assignment($1,'AL-med','REASSIGNED',$2,null)",[users.supervisor,users.bea]);
 assert.deepEqual((await notices('bea')).map(n=>[n.resource_id,n.type]),[['AL-med','MEDIUM_RISK_ALERT']]);
 assert.equal(await scalar("select public.can_access_team_alert($1,'AL-med')",[users.bea]),true);
 assert.equal(await scalar("select public.can_access_team_alert($1,'AL-med')",[users.ali]),false);
});

test('a new MEDIUM/HIGH alert reaches only Auditors whose active scope already grants the transaction',async()=>{
 const vendor=await invoke('assign_audit_scope',users.supervisor,[users.ali,'VENDOR',await vendorRef('V-3')]);
 await invoke('assign_audit_scope',users.supervisor,[users.cal,'TRANSACTION','20-other']);
 await newAlert('AL-v','31-vendor','MEDIUM');
 await newAlert('AL-t','20-other','HIGH');
 await newAlert('AL-none','40-low','MEDIUM');
 await newAlert('AL-lowsev','10-case','LOW');
 const scoped=async(who)=>(await notices(who)).filter(n=>n.resource_type==='TRANSACTION').map(n=>[n.resource_id,n.type,n.title]);
 assert.deepEqual(await scoped('ali'),[['31-vendor','MEDIUM_RISK_ALERT','Medium-risk alert in your audit scope']]);
 assert.deepEqual(await scoped('cal'),[['20-other','HIGH_RISK_ALERT','High-risk alert in your audit scope']]);
 assert.deepEqual(await scoped('bea'),[]);assert.deepEqual(await scoped('outsider'),[]);
 // Auditors never receive the unassigned ALERT resource.
 for(const who of ['ali','bea','cal','outsider']) assert.equal((await notices(who)).filter(n=>['AL-v','AL-t','AL-none'].includes(n.resource_id)).length,0,who);
 for(const [who,tx] of [['ali','31-vendor'],['cal','20-other']]) assert.ok((await txIds(who)).includes(tx),`${who} may open ${tx}`);
 // Admin/Supervisor alert notices are unchanged.
 assert.equal((await notices('supervisor','MEDIUM_RISK_ALERT')).filter(n=>n.resource_type==='ALERT').length,2);
 await invoke('revoke_audit_scope',users.supervisor,[vendor.id]);
 await newAlert('AL-v2','30-vendor','MEDIUM');
 assert.deepEqual((await scoped('ali')).length,1,'revoked scope receives nothing new');
});

test('new functions and table are not reachable by unprivileged database roles',async()=>{
 const grants=(await db.query(`select
  has_function_privilege('anon','public.add_case_participant(uuid,uuid,uuid)','execute') anon_add,
  has_function_privilege('authenticated','public.list_case_participants(uuid,uuid)','execute') auth_list,
  has_function_privilege('authenticated','public.is_case_collaborator(uuid,uuid)','execute') auth_check,
  has_function_privilege('service_role','public.case_participant_manager(uuid,uuid)','execute') service_manager,
  has_function_privilege('service_role','public.remove_case_participant(uuid,uuid,uuid)','execute') service_remove,
  has_table_privilege('authenticated','public.case_participants','select') auth_select,
  has_table_privilege('service_role','public.case_participants','insert') service_insert`)).rows[0];
 assert.deepEqual(grants,{anon_add:false,auth_list:false,auth_check:false,service_manager:false,service_remove:true,auth_select:false,service_insert:false});
});
