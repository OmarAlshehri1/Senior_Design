// Isolated SQL/HTTP export benchmark. Never listens on a network or reads credentials.
import {createInterface} from 'node:readline';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
const db=new PGlite({extensions:{pgcrypto}});
await db.exec("create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}'::jsonb)");
const folder=new URL('../migrations/',import.meta.url);
for(const name of (await readdir(folder)).filter(n=>n.endsWith('.sql')).sort())await db.exec(await readFile(new URL(name,folder),'utf8'));
const actor='10000000-0000-4000-8000-000000000001';
await db.query("insert into auth.users(id,email) values($1,'synthetic-report-benchmark@example.test')",[actor]);
await db.query("update user_profiles set name='Synthetic Report Benchmark',role='ADMIN',account_status='ACTIVE' where id=$1",[actor]);
const rows=Math.max(1,Math.min(1000,Number(process.env.REPORT_BENCH_ROWS_PER_DAY)||1000));
await db.query(`insert into public.transactions(id,transaction_timestamp,vendor_name,amount,currency,completeness_status)
 select 'SYN-RANGE-'||i, timestamptz '2026-10-31 21:00:00Z'+(i/$1)*interval '1 day'+(i%$1)*interval '1 minute',
 'Synthetic Supplier '||(i%20),100+(i%1000)*.25,case when i%3=0 then 'SAR' when i%3=1 then 'USD' else 'EUR' end,'COMPLETE'
 from generate_series(0,$1*30-1) i`,[rows]);
await db.exec(`insert into transaction_evaluations(transaction_id,evaluation_version,rule_status,rule_score,rule_results)
 select id,'1.0.0',case when n%10=0 then 'REVIEW' else 'PASSED' end,case when n%10=0 then 80 else 0 end,
 (select jsonb_agg(jsonb_build_object('rule_key',key,'rule_name',name,'status',case when n%10=0 and key='ghost_vendors' then 'FAILED' else 'PASSED' end))
 from (values ('segregation_of_duties','Segregation of Duties'),('approval_limits','Approval Limits'),('duplicate_payment','Duplicate Payments'),('invoice_splitting','Invoice Splitting'),('ghost_vendors','Ghost Vendors')) controls(key,name))
 from (select id,replace(id,'SYN-RANGE-','')::int n from transactions) tx;
 insert into transaction_risk_scores(transaction_id,scoring_version,rule_evaluation_version,anomaly_model_version,rule_score,ai_score,risk_score,risk_level)
 select id,'1.0.0','1.0.0','1.0.0',case when n%10=0 then 80 else 0 end,case when n%10=0 then 100 else 50 end,
 case when n%10=0 then 88 else 20 end,case when n%10=0 then 'HIGH' else 'LOW' end
 from (select id,replace(id,'SYN-RANGE-','')::int n from transactions) tx;
 insert into alerts(transaction_id,severity,title,description,reason,risk_score,risk_scoring_version,request_received_at)
 select transaction_id,'HIGH','Synthetic alert','Benchmark-only saved snapshot','Synthetic control exception',88,'1.0.0',now()
 from transaction_risk_scores where risk_level='HIGH';`);
console.log(JSON.stringify({ready:true,actor,rows_per_day:rows}));
const allowed=new Set(['get_business_report_range_source','save_business_report','read_business_reports']);
let queue=Promise.resolve();
createInterface({input:process.stdin}).on('line',line=>{
 queue=queue.then(async()=>{
  try{
   const {name,payload}=JSON.parse(line);if(!allowed.has(name))throw Error('Unapproved fixture operation');
   const entries=Object.entries(payload);if(entries.some(([k])=>!/^p_[a-z_]+$/.test(k)))throw Error('Invalid parameter');
   const result=await db.query(`select public.${name}(${entries.map(([k],i)=>`${k}=>$${i+1}`).join(',')}) value`,entries.map(([,v])=>v));
   console.log(JSON.stringify({result:result.rows[0].value}));
  }catch(error){console.log(JSON.stringify({error:error.message,code:error.code}));}
 });
});
