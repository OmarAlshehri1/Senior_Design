// Runs the exact manual files backend/scripts/expo_seed/demo_review_layer_expo.{dry_run,apply,rollback}.sql
// against an isolated database with 20 EXPO accounts and 1,300 alerts.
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
const script = (name) => readFile(new URL(`../scripts/expo_seed/demo_review_layer_expo.${name}.sql`, import.meta.url), 'utf8');
const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];

const TEAMS = { 'Procurement Audit': ['khalid', 'faisal', 'nawaf', 'saad', 'turki'], 'Vendor Compliance': ['sultan', 'rakan', 'hamad', 'ziyad'],
  'Payments Assurance': ['abdulaziz', 'mohammed', 'yousef', 'bandar'], 'Expense Controls': ['majed', 'sara', 'meshal', 'abdullah'], 'Treasury & Disbursements': ['reem', 'lama', 'nasser'] };
const id = (n) => `60000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const users = { admin: id(99), omar: id(98) };
await db.query("insert into auth.users(id,email) values($1,'admin@example.test'),($2,'omar@example.test')", [users.admin, users.omar]);
await db.query("update public.user_profiles set name='Admin',role='ADMIN',account_status='ACTIVE' where id=$1", [users.admin]);
await db.query("update public.user_profiles set name='Omar',role='SUPERVISOR',account_status='ACTIVE' where id=$1", [users.omar]);
let n = 1;
for (const [teamName, [sup, ...auditors]] of Object.entries(TEAMS)) {
  for (const k of [sup, ...auditors]) {
    users[k] = id(n++);
    await db.query("insert into auth.users(id,email,raw_user_meta_data) values($1,$2,'{\"expo_seed\":\"EXPO-2026-12\"}')", [users[k], `${k}.demo@expo-audit.test`]);
    await db.query("update public.user_profiles set name=$2,role=$3,account_status='ACTIVE' where id=$1", [users[k], k, k === sup ? 'SUPERVISOR' : 'AUDITOR']);
  }
  const team = await scalar('insert into public.audit_teams(name,supervisor_id,created_by) values($1,$2,$3) returning id', [teamName, users[sup], users.admin]);
  for (const k of auditors) await db.query('insert into public.audit_team_memberships(user_id,team_id,added_by) values($1,$2,$3)', [users[k], team, users.admin]);
}
const omarTeam = await scalar("insert into public.audit_teams(name,supervisor_id,created_by) values('Retail Audit Team',$1,$2) returning id", [users.omar, users.admin]);

const COUNT = 1300;
const dataset = await scalar(`insert into public.primary_datasets(dataset_key,label,source_schema,currency,expected_rows,expected_amount,expected_vendors,source_sha256,model_version,model_sha256,model_bucket,model_object,model_threshold,scored_at,provenance)
 values('pop','Population fixture','PAYMENTS_SIMULATION_WORKBOOK','USD',$1,$2,1,repeat('b',64),'payments-primary-no-calendar-1.0.0',repeat('a',64),'private-models','local.joblib',99.51,clock_timestamp(),'{"registry_basis":"SIMULATION_WORKBOOK"}') returning id`, [COUNT, COUNT * 100]);
await db.query("insert into public.approved_vendors(dataset_id,vendor_id,vendor_name,source_reference) values($1,'V-1','Vendor One','fixture')", [dataset]);
const rows = Array.from({ length: COUNT }, (_, i) => ({ id: `tx-${i + 1}`, source_row: i + 2, transaction_timestamp: '2026-11-10T12:00:00Z', amount: 100, category: null, vendor_id: 'V-1', vendor_name: 'Vendor One',
  invoice_number: `INV-${i}`, currency: 'USD', created_by: 'a', approved_by: 'b', approver_role: 'SUPERVISOR', approval_limit: 1000, completeness_status: 'COMPLETE', missing_fields: [],
  primary_rule_mask: 0, primary_rule_scaled: 0, primary_ai_scaled: 5000, primary_risk_scaled: 2000, primary_duplicate_count: 1, primary_window_count: 0, primary_window_total: 100, primary_raw_severity: 0.6 }));
await scalar('select public.import_primary_payment_batch($1::smallint,0,$2::jsonb)', [dataset, JSON.stringify(rows)]);
await scalar('select public.seal_primary_dataset($1::smallint)', [dataset]);
await scalar('select public.activate_primary_dataset($1::smallint,0::smallint)', [dataset]);
await db.query("insert into public.alerts(id,transaction_id,severity,title,description,reason,risk_score,risk_scoring_version,request_received_at) select 'AL-'||i,'tx-'||i,'MEDIUM','Alert','Description','Reason',60,'1.0.0',clock_timestamp() from generate_series(1,$1) i", [COUNT]);
// Genuine state: 3 reviewed alerts and 5 pending assignments (Faisal 3, Omar 2), one case on AL-20.
await db.query("update public.alerts set status='REVIEWED',reviewed_at=clock_timestamp() where id in ('AL-1','AL-2','AL-3')");
const procurement = await scalar("select id from public.audit_teams where name='Procurement Audit'");
await db.query("insert into public.alert_assignments(alert_id,team_id,assignee_id,status,updated_by) select 'AL-'||i,$1,$2,'ASSIGNED',$3 from generate_series(4,6) i", [procurement, users.faisal, users.khalid]);
await db.query("insert into public.alert_assignments(alert_id,team_id,assignee_id,status,updated_by) select 'AL-'||i,$1,$2,'ASSIGNED',$2 from generate_series(7,8) i", [omarTeam, users.omar]);
const caseOf = async (actor, assignee, tx) => (await scalar("select public.create_case($1,'TRANSACTION',$2,'Fixture','Fixture case','LOW',null,$3)", [actor, tx, assignee])).id;
const expoCase = await caseOf(users.khalid, users.faisal, 'tx-20');
const omarCase = await caseOf(users.omar, users.omar, 'tx-21');
const due = (c) => scalar("select to_char(sla_due_at at time zone 'UTC','YYYY-MM-DD HH24:MI') from public.audit_cases where id=$1", [c]);
const genuine = async () => [await scalar("select md5(string_agg(concat_ws('|',id,status,reviewed_at),',' order by id)) from public.alerts"),
  await scalar("select md5(string_agg(concat_ws('|',alert_id,assignee_id,status,updated_at),',' order by alert_id)) from public.alert_assignments"),
  await scalar('select count(*) from public.review_records'), await scalar('select count(*) from public.transactions')].join('/');

test('dry run reports the plan and rolls back everything', async () => {
  const before = await genuine();
  const omarDue = await due(omarCase);
  await assert.rejects(db.exec(await script('dry_run')), (error) => {
    assert.match(error.message, /^DRY RUN OK /);
    const summary = JSON.parse(error.message.slice('DRY RUN OK '.length));
    assert.equal(summary.genuine_reviewed, 3);
    assert.equal(summary.demo_rows, 1171);
    assert.equal(summary.deadlines_extended, 1);
    assert.deepEqual([summary.admin.reviewed, summary.admin.in_review, summary.admin.demo_reviewed], [1174, 5, 1171]);
    assert.equal(Object.values(summary.per_person).reduce((a, b) => a + b, 0), 1171);
    return true;
  });
  assert.equal(await scalar('select count(*) from public.expo_demo_alert_reviews'), 0, 'rolled back');
  assert.equal(await genuine(), before);
  assert.equal(await due(omarCase), omarDue);
  assert.notEqual(await due(expoCase), '2026-12-31 15:00');
});

test('apply reaches the target without touching genuine state, and refuses to run twice', async () => {
  const before = await genuine();
  const omarDue = await due(omarCase);
  await db.exec(await script('apply'));
  assert.equal(await genuine(), before, 'alerts, assignments, review records and transactions unchanged');
  assert.equal(await scalar("select count(*) from public.alerts where status='REVIEWED'"), 3, 'genuine reviewed alerts unchanged');
  const admin = await scalar('select public.get_dashboard_work_progress($1)', [users.admin]);
  assert.deepEqual(admin.alerts, { unassigned: 1300 - 1174 - 5, in_review: 5, reviewed: 1174, assigned: 1176, demo_in_review: 0, demo_reviewed: 1171 });
  const khalid = await scalar('select public.get_dashboard_work_progress($1)', [users.khalid]);
  const faisal = khalid.members.find((m) => m.name === 'faisal');
  assert.equal(faisal.remaining, 3, 'genuine pending work stays pending');
  assert.ok(faisal.demo_reviewed > 0 && faisal.reviewed === faisal.demo_reviewed);
  const perPerson = khalid.members.map((m) => m.demo_reviewed);
  assert.equal(new Set(perPerson).size, perPerson.length, 'workloads differ');
  const own = await scalar('select public.get_dashboard_work_progress($1)', [users.faisal]);
  assert.deepEqual([own.alerts.assigned, own.alerts.in_review, own.alerts.reviewed], [faisal.assigned, 3, faisal.reviewed]);
  assert.equal(await due(expoCase), '2026-12-31 15:00', 'unfinished EXPO case extended');
  assert.equal(await due(omarCase), omarDue, 'non-EXPO case untouched');
  await assert.rejects(db.exec(await script('apply')), /already populated/);
});

test('rollback removes only demonstration data', async () => {
  const before = await genuine();
  await db.exec(await script('rollback'));
  assert.equal(await scalar('select count(*) from public.expo_demo_alert_reviews'), 0);
  assert.equal(await genuine(), before);
  const admin = await scalar('select public.get_dashboard_work_progress($1)', [users.admin]);
  assert.deepEqual([admin.alerts.reviewed, admin.alerts.in_review, admin.alerts.demo_reviewed], [3, 5, 0]);
});
