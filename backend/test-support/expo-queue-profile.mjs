// Isolated derived-queue query profiling; no financial records or remote calls.
import {readFile,readdir,writeFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
const db=new PGlite({extensions:{pgcrypto}});
await db.exec("create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}'::jsonb)");
const folder=new URL('../migrations/',import.meta.url);
for(const name of (await readdir(folder)).filter(n=>n.endsWith('.sql')).sort())await db.exec(await readFile(new URL(name,folder),'utf8'));
for(let i=0;i<6;i++)await db.query('select public.claim_ingestion_validation()');
await db.exec(`insert into ingestion_sources(id,organization_id,credential_hash,mapping_version,active) values('queue-profile','20000000-0000-4000-8000-000000000001',repeat('a',64),'v1',true);
insert into ingestion_receipts(source_id,organization_id,event_id,record_id,schema_version,event_type,mapping_version,fingerprint,original_payload,envelope)
select 'queue-profile','20000000-0000-4000-8000-000000000001','queue-'||i,'queue-'||i,'1.0','transaction.created','v1',repeat('b',64),'{}','{}' from generate_series(1,9477)i;
insert into ingestion_jobs(receipt_id)select id from ingestion_receipts;`);
const original=`select q.* from public.ingestion_jobs q join public.ingestion_receipts receipt on receipt.id=q.receipt_id join public.ingestion_sources s on s.id=receipt.source_id and s.organization_id=receipt.organization_id where s.active and ((q.status='PENDING' and q.available_at<=clock_timestamp()) or(q.status='VALIDATING' and q.lease_until<=clock_timestamp())) order by q.available_at,q.created_at,q.receipt_id for update of q skip locked limit 1`;
const candidate=`select q.* from public.ingestion_jobs q where q.status in ('PENDING','VALIDATING') and ((q.status='PENDING' and q.available_at<=clock_timestamp()) or(q.status='VALIDATING' and q.lease_until<=clock_timestamp())) and exists(select 1 from public.ingestion_receipts receipt join public.ingestion_sources s on s.id=receipt.source_id and s.organization_id=receipt.organization_id where receipt.id=q.receipt_id and s.active offset 0) order by q.available_at,q.created_at,q.receipt_id for update of q skip locked limit 1`;
const cachedStart=performance.now();await db.query('select public.claim_ingestion_validation()');const cachedClaimMs=performance.now()-cachedStart;console.log('cached claim',cachedClaimMs);
const results={cachedClaimMs,environment:'In-memory PGlite, 9,477 derived intake queue rows, all real migrations; no canonical financial transactions generated',queries:[]};
for(const [name,sql]of [['original',original],['candidate',candidate]]){
 const start=performance.now();const plan=await db.query('explain (analyze,buffers,format json) '+sql);results.queries.push({name,ms:performance.now()-start,plan:plan.rows});console.log(name,results.queries.at(-1).ms);
}
await db.exec('analyze ingestion_sources;analyze ingestion_receipts;analyze ingestion_jobs');
const refreshedStart=performance.now();await db.query('select public.claim_ingestion_validation()');results.refreshedClaimMs=performance.now()-refreshedStart;console.log('refreshed claim',results.refreshedClaimMs);
let start=performance.now();let plan=await db.query('explain (analyze,buffers,format json) '+original);results.queries.push({name:'original-after-analyze',ms:performance.now()-start,plan:plan.rows});
await writeFile(new URL('../../docs/evidence/expo-acceptance/validation-queue-profile.json',import.meta.url),JSON.stringify(results,null,2)+'\n');await db.close();
