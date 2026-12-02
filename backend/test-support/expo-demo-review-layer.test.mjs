// EXPO demonstration review layer: isolated from genuine alert state, team-scoped,
// overridden by any genuine assignment/review, and fully reversible.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const db = new PGlite({ extensions: { pgcrypto } });
after(() => db.close());
await db.exec("create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}'::jsonb)");
const directory = new URL('../migrations/', import.meta.url);
for (const name of (await readdir(directory)).filter((n) => n.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(name, directory), 'utf8'));

const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const users = {};
const EXPO = new Set(['Khalid', 'Faisal', 'Nawaf', 'Sultan', 'Rakan']);
for (const [i, name, role] of [[1, 'Admin', 'ADMIN'], [2, 'Khalid', 'SUPERVISOR'], [3, 'Faisal', 'AUDITOR'], [4, 'Nawaf', 'AUDITOR'],
  [5, 'Sultan', 'SUPERVISOR'], [6, 'Rakan', 'AUDITOR'], [7, 'RealAuditor', 'AUDITOR']]) {
  const id = `50000000-0000-4000-8000-${String(i).padStart(12, '0')}`; users[name] = id;
  await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)', [id, `${name.toLowerCase()}@example.test`, JSON.stringify(EXPO.has(name) ? { expo_seed: 'EXPO-2026-12' } : {})]);
  await db.query("update public.user_profiles set name=$2,role=$3,account_status='ACTIVE' where id=$1", [id, name, role]);
}
const team = await scalar("insert into public.audit_teams(name,supervisor_id,created_by) values('Procurement Audit',$1,$2) returning id", [users.Khalid, users.Admin]);
const otherTeam = await scalar("insert into public.audit_teams(name,supervisor_id,created_by) values('Vendor Compliance',$1,$2) returning id", [users.Sultan, users.Admin]);
for (const name of ['Faisal', 'Nawaf', 'RealAuditor']) await db.query('insert into public.audit_team_memberships(user_id,team_id,added_by) values($1,$2,$3)', [users[name], team, users.Admin]);
await db.query('insert into public.audit_team_memberships(user_id,team_id,added_by) values($1,$2,$3)', [users.Rakan, otherTeam, users.Admin]);

const ids = Array.from({ length: 10 }, (_, i) => `tx-${i + 1}`);
const dataset = await scalar(`insert into public.primary_datasets(dataset_key,label,source_schema,currency,expected_rows,expected_amount,expected_vendors,source_sha256,model_version,model_sha256,model_bucket,model_object,model_threshold,scored_at,provenance)
 values('demo','Demo fixture','PAYMENTS_SIMULATION_WORKBOOK','USD',$1,$2,1,repeat('b',64),'payments-primary-no-calendar-1.0.0',repeat('a',64),'private-models','local.joblib',99.51,clock_timestamp(),'{"registry_basis":"SIMULATION_WORKBOOK"}') returning id`, [ids.length, ids.length * 100]);
await db.query("insert into public.approved_vendors(dataset_id,vendor_id,vendor_name,source_reference) values($1,'V-1','Vendor One','fixture')", [dataset]);
const batch = ids.map((id, i) => ({ id, source_row: i + 2, transaction_timestamp: `2026-11-${10 + i}T12:00:00Z`, amount: 100, category: null, vendor_id: 'V-1', vendor_name: 'Vendor One',
  invoice_number: `INV-${i}`, currency: 'USD', created_by: 'a', approved_by: 'b', approver_role: 'SUPERVISOR', approval_limit: 1000, completeness_status: 'COMPLETE', missing_fields: [],
  primary_rule_mask: 0, primary_rule_scaled: 0, primary_ai_scaled: 5000, primary_risk_scaled: 2000, primary_duplicate_count: 1, primary_window_count: 0, primary_window_total: 100, primary_raw_severity: 0.6 }));
await scalar('select public.import_primary_payment_batch($1::smallint,0,$2::jsonb)', [dataset, JSON.stringify(batch)]);
await scalar('select public.seal_primary_dataset($1::smallint)', [dataset]);
await scalar('select public.activate_primary_dataset($1::smallint,0::smallint)', [dataset]);
for (const [i, tx] of ids.entries()) {
  await db.query("insert into public.alerts(id,transaction_id,severity,title,description,reason,risk_score,risk_scoring_version,request_received_at) values($1,$2,'MEDIUM','Alert','Description','Reason',60,'1.0.0',clock_timestamp())", [`AL-${i + 1}`, tx]);
}
// Genuine state: AL-1 assigned to Faisal (in review), AL-2 genuinely reviewed by RealAuditor.
await db.query("insert into public.alert_assignments(alert_id,team_id,assignee_id,status,updated_by) values('AL-1',$1,$2,'ASSIGNED',$3),('AL-2',$1,$4,'ASSIGNED',$3)", [team, users.Faisal, users.Khalid, users.RealAuditor]);
await db.query("update public.alerts set status='REVIEWED',reviewed_at=clock_timestamp() where id='AL-2'");

const progress = (who) => scalar('select public.get_dashboard_work_progress($1)', [users[who]]);
const genuine = () => scalar("select md5(string_agg(concat_ws('|',id,status,reviewed_at),',' order by id)) from public.alerts")
  .then(async (alerts) => alerts + (await scalar("select count(*) from public.review_records")) + (await scalar("select md5(coalesce(string_agg(concat_ws('|',alert_id,assignee_id,status),',' order by alert_id),'')) from public.alert_assignments")));
const demo = (alert, who, teamId, status = 'REVIEWED') => db.query("insert into public.expo_demo_alert_reviews(alert_id,status,assignee_id,team_id,batch) values($1,$2,$3,$4,'EXPO-TEST')", [alert, status, users[who], teamId]);

test('without demonstration rows the function reports genuine state only', async () => {
  const admin = await progress('Admin');
  assert.deepEqual(admin.alerts, { unassigned: 8, in_review: 1, reviewed: 1, assigned: 2, demo_in_review: 0, demo_reviewed: 0 });
  const faisal = await progress('Faisal');
  assert.deepEqual(faisal.alerts, { unassigned: null, in_review: 1, reviewed: 0, assigned: 1, demo_in_review: 0, demo_reviewed: 0 });
});

test('demonstration rows change Dashboard counts, are reported separately and never touch genuine state', async () => {
  const before = await genuine();
  await demo('AL-3', 'Faisal', team); await demo('AL-4', 'Faisal', team); await demo('AL-5', 'Nawaf', team);
  await demo('AL-6', 'Khalid', team); await demo('AL-7', 'Rakan', otherTeam); await demo('AL-8', 'Nawaf', team, 'IN_REVIEW');
  assert.equal(await genuine(), before, 'alerts, review records and assignments are unchanged');
  const admin = await progress('Admin');
  assert.deepEqual(admin.alerts, { unassigned: 2, in_review: 2, reviewed: 6, assigned: 8, demo_in_review: 1, demo_reviewed: 5 });
  const khalid = await progress('Khalid');
  assert.deepEqual(khalid.alerts, { unassigned: null, in_review: 2, reviewed: 5, assigned: 7, demo_in_review: 1, demo_reviewed: 4 });
  const rows = Object.fromEntries(khalid.members.map((m) => [m.name, [m.assigned, m.reviewed, m.remaining, m.demo_reviewed]]));
  assert.deepEqual(rows, { Faisal: [3, 2, 1, 2], Nawaf: [2, 1, 1, 1], Khalid: [1, 1, 0, 1], RealAuditor: [1, 1, 0, 0] });
  for (const m of khalid.members) assert.equal(m.assigned, m.reviewed + m.remaining);
  assert.ok(!JSON.stringify(khalid).includes(users.Rakan), 'other team demonstration rows are not visible');
  const sultan = await progress('Sultan');
  assert.deepEqual(sultan.alerts, { unassigned: null, in_review: 0, reviewed: 1, assigned: 1, demo_in_review: 0, demo_reviewed: 1 });
  const faisal = await progress('Faisal');
  assert.deepEqual(faisal.alerts, { unassigned: null, in_review: 1, reviewed: 2, assigned: 3, demo_in_review: 0, demo_reviewed: 2 });
  assert.equal(await scalar("select status from public.alerts where id='AL-3'"), 'ACTIVE', 'the alert itself stays ACTIVE');
});

test('any genuine assignment or review takes precedence over a demonstration row', async () => {
  await demo('AL-1', 'Nawaf', team); // AL-1 is genuinely assigned to Faisal
  await demo('AL-2', 'Nawaf', team); // AL-2 is genuinely reviewed by RealAuditor
  let khalid = await progress('Khalid');
  const nawaf = khalid.members.find((m) => m.name === 'Nawaf');
  assert.deepEqual([nawaf.assigned, nawaf.demo_reviewed], [2, 1], 'demonstration rows on genuine work are ignored');
  // A Supervisor genuinely assigns a demonstration-reviewed alert: it becomes genuine work in review.
  await db.query("insert into public.alert_assignments(alert_id,team_id,assignee_id,status,updated_by) values('AL-3',$1,$2,'ASSIGNED',$3)", [team, users.Nawaf, users.Khalid]);
  khalid = await progress('Khalid');
  assert.deepEqual([khalid.alerts.reviewed, khalid.alerts.demo_reviewed, khalid.alerts.in_review], [4, 3, 3]);
  await db.query("delete from public.alert_assignments where alert_id='AL-3'");
});

test('rows are limited to EXPO accounts in their own team, hidden from clients, and removable', async () => {
  await assert.rejects(demo('AL-9', 'RealAuditor', team), /EXPO demonstration accounts/);
  await assert.rejects(demo('AL-9', 'Rakan', team), /must belong to the team/);
  await assert.rejects(db.query("insert into public.expo_demo_alert_reviews(alert_id,status,assignee_id,team_id,batch) values('AL-9','DONE',$1,$2,'EXPO-TEST')", [users.Faisal, team]), /check/);
  await db.exec('set role authenticated');
  try { await assert.rejects(db.query('select * from public.expo_demo_alert_reviews'), /permission denied/); }
  finally { await db.exec('reset role'); }
  await db.query("delete from public.expo_demo_alert_reviews where batch='EXPO-TEST'");
  const admin = await progress('Admin');
  assert.deepEqual(admin.alerts, { unassigned: 8, in_review: 1, reviewed: 1, assigned: 2, demo_in_review: 0, demo_reviewed: 0 }, 'cleanup restores genuine counts');
});
