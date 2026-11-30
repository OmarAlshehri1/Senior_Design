// Scratch benchmark (not a test): Phase 3 legacy analytics body vs restored dataset-aware body at production scale.
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
const N=Number(process.env.ROWS||47531);
process.on('unhandledRejection',(e)=>{console.log('BENCH ERROR',e.message,e.where||'');process.exit(1);});
const db=new PGlite({extensions:{pgcrypto}});
await db.exec("create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}'::jsonb)");
const dir=new URL('../migrations/',import.meta.url);const PHASE3='20261130220000_auditor_transaction_visibility.sql';
for(const n of (await readdir(dir)).filter(n=>n.endsWith('.sql')&&n<PHASE3).sort()) await db.exec(await readFile(new URL(n,dir),'utf8'));
const one=async(sql,a=[])=>Object.values((await db.query(sql,a)).rows[0])[0];
const admin='30000000-0000-4000-8000-000000000001';
await db.query("insert into auth.users(id,email) values($1,'admin@example.test')",[admin]);
await db.query("update public.user_profiles set role='ADMIN',account_status='ACTIVE',name='admin' where id=$1",[admin]);
const ds=await one(`insert into public.primary_datasets(dataset_key,label,source_schema,currency,expected_rows,expected_amount,expected_vendors,source_sha256,model_version,model_sha256,model_bucket,model_object,model_threshold,scored_at,provenance)
 values('bench','Bench','PAYMENTS_SIMULATION_WORKBOOK','USD',$1,$2,1,repeat('b',64),'payments-primary-no-calendar-1.0.0',repeat('a',64),'b','o',99.5,clock_timestamp(),'{"registry_basis":"SIMULATION_WORKBOOK"}') returning id`,[N,N]);
await db.query("insert into public.approved_vendors(dataset_id,vendor_id,vendor_name,source_reference) values($1,'V','Vendor','bench')",[ds]);
for(let start=0,batch=0;start<N;start+=2000,batch++) {
 const rows=Array.from({length:Math.min(2000,N-start)},(_,k)=>{const i=start+k;return {id:`B-${i}`,source_row:i+2,transaction_timestamp:'2026-11-01T00:00:00Z',amount:1,category:'C'+(i%20),vendor_id:'V',vendor_name:'Vendor',invoice_number:'I'+i,currency:'USD',created_by:'a',approved_by:'b',approver_role:'R',approval_limit:10,completeness_status:'COMPLETE',missing_fields:[],primary_rule_mask:i%7,primary_rule_scaled:2000*[0,1,1,2,1,2,2][i%7],primary_ai_scaled:(i*37)%10000,primary_risk_scaled:Math.round((3*2000*[0,1,1,2,1,2,2][i%7]+2*((i*37)%10000))/5),primary_duplicate_count:1,primary_window_count:0,primary_window_total:1,primary_raw_severity:0.5};});
 await one('select public.import_primary_payment_batch($1::smallint,$2,$3::jsonb)',[ds,batch,JSON.stringify(rows)]);
}
await one('select public.seal_primary_dataset($1::smallint)',[ds]);await one('select public.activate_primary_dataset($1::smallint,0::smallint)',[ds]);
await db.exec('analyze');
const time=async(label)=>{const t=performance.now();const r=await one('select public.get_authoritative_analytics($1,30)',[admin]);const ms=performance.now()-t;
 const d=await one('select public.get_dashboard_summary($1)',[admin]);console.log(label,'ms',ms.toFixed(0),'analytics total',r.coverage.total_transactions,'dashboard total',d.total_transactions);};
await time('pre-Phase3 dataset-aware');
await db.exec(await readFile(new URL(PHASE3,dir),'utf8'));await time('Phase 3 legacy body');
await db.exec(await readFile(new URL('20261201090000_restore_dataset_aware_analytics.sql',dir),'utf8'));await time('restored (Phase 9)');
await db.close();
