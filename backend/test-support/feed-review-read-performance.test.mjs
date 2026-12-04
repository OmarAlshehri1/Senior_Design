// Parity and authorization for 20261204180000_feed_review_read_performance.sql.
// Synthetic fixture only. Outputs are captured before the migration, then compared after it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createReviewFixture} from './feed-review-fixture.mjs';

const MIGRATION='20261204180000_feed_review_read_performance.sql';
const SOURCES=['SYNTHETIC-A','SYNTHETIC-B'];

async function scenario() {
  const fixture=await createReviewFixture({exclude:[MIGRATION]});
  const {db,users,teams,add,transactions}=fixture;
  // Extra rows: scored results, a later revision that flips a row to failed, and team-assigned exceptions.
  const extra=[];
  extra.push(await add(10,{amount:'5000.00',currency:'SAR',failure:'approval_limits',riskScore:81.5,riskLevel:'HIGH'}));
  extra.push(await add(11,{amount:'700.00',currency:'SAR',failure:'segregation_of_duties',riskScore:55.25,riskLevel:'MEDIUM'}));
  extra.push(await add(12,{amount:'90.00',currency:'SAR',riskScore:12.75,riskLevel:'LOW'}));
  extra.push(await add(13,{amount:'91.00',currency:'SAR',riskScore:null,riskLevel:null}));
  extra.push(await add(14,{amount:'92.00',currency:'SAR',failure:'duplicate_payment',riskScore:60,riskLevel:'MEDIUM'}));
  await db.query("select act_on_feed_exception($1,'SYNTHETIC-A',$2,'ASSIGN',0,'SYNTHETIC assignment',$3,null)",[users.admin,extra[0],teams.A]);
  await db.query("select act_on_feed_exception($1,'SYNTHETIC-A',$2,'ASSIGN',0,'SYNTHETIC assignment',$3,null)",[users.admin,extra[4],teams.B]);
  // Revision for row 12 (passed -> failed) through the real request/claim path is not needed for read parity;
  // insert the immutable revision rows directly as the worker would have saved them.
  await db.exec(`insert into feed_audit_contexts(source_id,version,configuration) values('SYNTHETIC-A','synthetic-v2','{"schema_version":"1.0"}')`);
  const batch=(await db.query(`insert into feed_assessment_batches(source_id,context_version,actor_id,reason,request_key,request_fingerprint)
    values('SYNTHETIC-A','synthetic-v2',$1,'SYNTHETIC revision',gen_random_uuid(),repeat('e',64)) returning id`,[users.admin])).rows[0].id;
  const request=(await db.query(`insert into feed_assessment_requests(batch_id,transaction_id,source_id,context_version,revision)
    values($1,$2,'SYNTHETIC-A','synthetic-v2',1) returning id`,[batch,extra[2]])).rows[0].id;
  const rules=['segregation_of_duties','approval_limits','duplicate_payment','invoice_splitting','ghost_vendors']
    .map(rule_key=>({rule_key,status:rule_key==='ghost_vendors'?'FAILED':'PASSED',detail:'SYNTHETIC',evidence:{gate_reasons:[]}}));
  await db.query('insert into feed_assessment_jobs(request_id,status) values($1,$2)',[request,'COMPLETED']);
  await db.query('insert into feed_assessment_results(request_id,bundle) values($1,$2)',[request,JSON.stringify({rule_results:rules,
    coverage:{total:5,evaluated:5,failed:1,not_evaluated:0},risk_score:78.4,risk_level:'HIGH',ai_score:97.2})]);
  // An inactive team must not grant access.
  await db.query('update audit_teams set is_active=false where id=$1',[teams.B]);
  const stranger='10000000-0000-4000-8000-000000000099';
  await db.query('insert into auth.users(id,email) values($1,$2)',[stranger,'stranger@example.test']);
  await db.query("update user_profiles set name='SYNTHETIC stranger',role='AUDITOR',account_status='ACTIVE' where id=$1",[stranger]);
  return {...fixture,all:[...transactions,...extra],actors:{...users,stranger}};
}

async function call(db,sql,args) {
  try { return {ok:(await db.query(sql,args)).rows[0].r}; }
  catch(error) { return {error:error.code||error.message}; }
}

async function capture({db,actors,all}) {
  const out={};
  for(const [name,actor] of Object.entries(actors)) for(const source of SOURCES) {
    for(const [page,size] of [[1,3],[1,25],[2,2],[3,2],[1,100],[50,10]])
      out[`exc:${name}:${source}:${page}:${size}`]=await call(db,'select read_feed_exceptions($1,$2,$3,$4) r',[actor,source,page,size]);
    for(const id of all) out[`exc-id:${name}:${source}:${id}`]=await call(db,'select read_feed_exceptions($1,$2,1,25,$3) r',[actor,source,id]);
    out[`sum:${name}:${source}`]=await call(db,'select read_feed_summary_report($1,$2) r',[actor,source]);
  }
  return out;
}

const strip=(value)=>JSON.parse(JSON.stringify(value,(key,v)=>key==='as_of'?undefined:v));

test('read_feed_exceptions output and authorization are identical; summary only gains the risk object', async () => {
  const fixture=await scenario();
  const before=await capture(fixture);
  await fixture.db.exec(await readFile(new URL(`../migrations/${MIGRATION}`,import.meta.url),'utf8'));
  const after=await capture(fixture);
  let summaries=0,allowedExceptionReads=0,denied=0;
  for(const key of Object.keys(before)) {
    if(key.startsWith('sum:')&&before[key].ok) {
      summaries++;
      const {risk,...rest}=after[key].ok;
      assert.deepEqual(strip(rest),strip(before[key].ok),key);
      const rows=await fixture.db.query(`select r.bundle from feed_transactions t join feed_effective_audit_results r on r.transaction_id=t.id where t.source_id=$1`,[key.split(':')[2]]);
      if(before[key].ok.scope==='SOURCE') {
        const scored=rows.rows.filter(x=>x.bundle.risk_score!==null&&x.bundle.risk_score!==undefined);
        assert.equal(risk.scored,scored.length,key);
        for(const level of ['HIGH','MEDIUM','LOW']) assert.equal(risk[level.toLowerCase()],scored.filter(x=>x.bundle.risk_level===level).length,`${key} ${level}`);
        assert.equal(risk.unscored,rows.rows.length-scored.length,key);
      }
    } else {
      assert.deepEqual(after[key],before[key],key);
      if(after[key].ok) allowedExceptionReads++; else denied++;
    }
  }
  assert.ok(summaries>=2&&allowedExceptionReads>20&&denied>10,`coverage ${summaries}/${allowedExceptionReads}/${denied}`);
  // The revision that turned row 12 into a failed record is visible to Admin after the change, as before.
  const admin=after['exc:admin:SYNTHETIC-A:1:100'].ok;
  assert.ok(admin.items.some(item=>item.id===fixture.all[7]),'revision-derived exception present');
  // Exact Admin risk object for source A: HIGH 81.5 + revision 78.4; MEDIUM 55.25 + 60; unscored = saved results without a combined score (pending/blocked rows have none).
  assert.deepEqual(after['sum:admin:SYNTHETIC-A'].ok.risk,{scored:4,high:2,medium:2,low:0,unscored:4,ai_scored:1,average_risk_score:'68.79'});
});

test('the new exceptions function no longer calls can_review_feed_exception per row and keeps grants', async () => {
  const fixture=await createReviewFixture();
  const {rows}=await fixture.db.query(`select p.proname,pg_get_functiondef(p.oid) d,p.proacl::text acl,p.prosecdef,p.provolatile,p.proconfig
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('read_feed_exceptions','read_feed_summary_report') order by 1`);
  assert.equal(rows.length,2);
  assert.doesNotMatch(rows[0].d,/can_review_feed_exception\(p_actor,t\.id\)\)/);
  for(const row of rows) {
    assert.equal(row.prosecdef,true); assert.equal(row.provolatile,'s');
    assert.match(row.acl,/service_role=X/); assert.doesNotMatch(row.acl,/anon|authenticated|=X\/[a-z_]+,=/);
  }
  assert.deepEqual(rows[1].proconfig,['search_path=""','statement_timeout=50s']);
  for(const role of ['anon','authenticated']) {
    await fixture.db.exec(`set role ${role}`);
    await assert.rejects(fixture.db.query("select read_feed_exceptions('10000000-0000-4000-8000-000000000001','SYNTHETIC-A')"));
    await fixture.db.exec('reset role');
  }
});
