// get_dashboard_work_progress: read-only, role-scoped alert-review and case progress.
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
for (const [i, name, role] of [[1, 'Admin', 'ADMIN'], [2, 'Khalid', 'SUPERVISOR'], [3, 'Faisal', 'AUDITOR'], [4, 'Nawaf', 'AUDITOR'],
  [5, 'Outsider', 'AUDITOR'], [6, 'Sultan', 'SUPERVISOR'], [7, 'Idle', 'AUDITOR'], [8, 'Lonely', 'SUPERVISOR']]) {
  const id = `40000000-0000-4000-8000-${String(i).padStart(12, '0')}`; users[name] = id;
  await db.query('insert into auth.users(id,email) values($1,$2)', [id, `${name.toLowerCase()}@example.test`]);
  await db.query("update public.user_profiles set name=$2,role=$3,account_status='ACTIVE' where id=$1", [id, name, role]);
}
const team = await scalar("insert into public.audit_teams(name,supervisor_id,created_by) values('Procurement Audit',$1,$2) returning id", [users.Khalid, users.Admin]);
const otherTeam = await scalar("insert into public.audit_teams(name,supervisor_id,created_by) values('Vendor Compliance',$1,$2) returning id", [users.Sultan, users.Admin]);
for (const name of ['Faisal', 'Nawaf', 'Idle']) await db.query('insert into public.audit_team_memberships(user_id,team_id,added_by) values($1,$2,$3)', [users[name], team, users.Admin]);
await db.query('insert into public.audit_team_memberships(user_id,team_id,added_by) values($1,$2,$3)', [users.Outsider, otherTeam, users.Admin]);

const ids = Array.from({ length: 9 }, (_, i) => `tx-${i + 1}`);
const dataset = await scalar(`insert into public.primary_datasets(dataset_key,label,source_schema,currency,expected_rows,expected_amount,expected_vendors,source_sha256,model_version,model_sha256,model_bucket,model_object,model_threshold,scored_at,provenance)
 values('progress','Progress fixture','PAYMENTS_SIMULATION_WORKBOOK','USD',$1,$2,1,repeat('b',64),'payments-primary-no-calendar-1.0.0',repeat('a',64),'private-models','local.joblib',99.51,clock_timestamp(),'{"registry_basis":"SIMULATION_WORKBOOK"}') returning id`, [ids.length, ids.length * 100]);
await db.query("insert into public.approved_vendors(dataset_id,vendor_id,vendor_name,source_reference) values($1,'V-1','Vendor One','fixture')", [dataset]);
const batch = ids.map((id, i) => ({ id, source_row: i + 2, transaction_timestamp: `2026-11-${20 + i}T12:00:00Z`, amount: 100, category: null, vendor_id: 'V-1', vendor_name: 'Vendor One',
  invoice_number: `INV-${i}`, currency: 'USD', created_by: 'a', approved_by: 'b', approver_role: 'SUPERVISOR', approval_limit: 1000, completeness_status: 'COMPLETE', missing_fields: [],
  primary_rule_mask: 0, primary_rule_scaled: 0, primary_ai_scaled: 5000, primary_risk_scaled: 2000, primary_duplicate_count: 1, primary_window_count: 0, primary_window_total: 100, primary_raw_severity: 0.6 }));
await scalar('select public.import_primary_payment_batch($1::smallint,0,$2::jsonb)', [dataset, JSON.stringify(batch)]);
await scalar('select public.seal_primary_dataset($1::smallint)', [dataset]);
await scalar('select public.activate_primary_dataset($1::smallint,0::smallint)', [dataset]);

// Alerts: Faisal 4 (1 reviewed), Nawaf 1, Khalid 1 (self-assigned team work), Outsider 1 (other team), 2 unassigned.
const plan = [['AL-1', 'tx-1', 'Faisal', team, true], ['AL-2', 'tx-2', 'Faisal', team], ['AL-3', 'tx-3', 'Faisal', team], ['AL-4', 'tx-4', 'Faisal', team],
  ['AL-5', 'tx-5', 'Nawaf', team], ['AL-6', 'tx-6', 'Khalid', team], ['AL-7', 'tx-7', 'Outsider', otherTeam], ['AL-8', 'tx-8'], ['AL-9', 'tx-9', null, null, true]];
for (const [id, tx, who, tid, reviewed] of plan) {
  await db.query("insert into public.alerts(id,transaction_id,severity,title,description,reason,risk_score,risk_scoring_version,request_received_at) values($1,$2,'MEDIUM','Alert','Description','Reason',60,'1.0.0',clock_timestamp())", [id, tx]);
  if (who) await db.query("insert into public.alert_assignments(alert_id,team_id,assignee_id,status,updated_by) values($1,$2,$3,'ASSIGNED',$4)", [id, tid, users[who], users.Admin]);
  if (reviewed) await db.query("update public.alerts set status='REVIEWED',reviewed_at=clock_timestamp() where id=$1", [id]);
}
// An unassigned row for a previously assigned alert counts as unassigned, not as team work.
await db.query("insert into public.alert_assignments(alert_id,team_id,assignee_id,status,updated_by) values('AL-8',$1,null,'UNASSIGNED',$2)", [team, users.Admin]);

// Cases through the real workflow RPCs.
const invoke = (name, actor, args = []) => scalar(`select public.${name}(${[actor, ...args].map((_, i) => '$' + (i + 1)).join(',')})`, [actor, ...args]);
const open = (await invoke('create_case', users.Khalid, ['TRANSACTION', 'tx-1', 'Open review', 'Check', 'MEDIUM', null, users.Faisal])).id;
const closed = (await invoke('create_case', users.Khalid, ['TRANSACTION', 'tx-2', 'Closed review', 'Check', 'LOW', null, users.Faisal])).id;
await invoke('update_case_status', users.Faisal, [closed, 'RESOLVED', null]);
await invoke('request_case_closure', users.Faisal, [closed, 'NO_ISSUE_FOUND', 'Done', null]);
await invoke('decide_case_closure', users.Khalid, [closed, true, null]);
const requested = (await invoke('create_case', users.Khalid, ['TRANSACTION', 'tx-3', 'Requested', 'Check', 'LOW', null, users.Nawaf])).id;
await invoke('update_case_status', users.Nawaf, [requested, 'RESOLVED', null]);
await invoke('request_case_closure', users.Nawaf, [requested, 'NO_ISSUE_FOUND', 'Done', null]);
const investigating = (await invoke('create_case', users.Khalid, ['TRANSACTION', 'tx-4', 'Investigating', 'Check', 'HIGH', null, users.Nawaf])).id;
await invoke('update_case_status', users.Nawaf, [investigating, 'INVESTIGATING', null]);
await invoke('create_case', users.Sultan, ['TRANSACTION', 'tx-7', 'Other team', 'Check', 'LOW', null, users.Outsider]);
// Faisal collaborates on Nawaf's case: collaboration is not Faisal's own assigned work.
await invoke('add_case_participant', users.Khalid, [investigating, users.Faisal]);
// Faisal's open case is past due (the SLA worker has not run yet); the closed case was past due too but is complete.
await db.query("update public.audit_cases set sla_due_at=clock_timestamp()-interval '1 hour' where id in ($1,$2)", [open, closed]);

const progress = (who) => invoke('get_dashboard_work_progress', users[who]);
// Genuine-only fixture: demonstration counts are always zero here.
const core = ({ demo_reviewed, demo_in_review, ...rest }) => { assert.equal(demo_reviewed, 0); assert.equal(demo_in_review, 0); return rest; };
const caseKeys = (c) => [c.total, c.open, c.investigating, c.escalated, c.resolved, c.resolution_requested, c.closed, c.overdue];

test('Admin sees the organization: unassigned, in review, reviewed and every case', async () => {
  const before = await scalar("select md5(string_agg(to_jsonb(x)::text,',' order by x.id)) from (select id,status,reviewed_at from public.alerts) x");
  const result = await progress('Admin');
  assert.equal(result.scope, 'ORGANIZATION');
  assert.equal(result.team, null);
  assert.deepEqual(core(result.alerts), { unassigned: 1, in_review: 6, reviewed: 2, assigned: 7 });
  assert.deepEqual(caseKeys(result.cases), [5, 2, 1, 0, 0, 1, 1, 1]);
  assert.deepEqual(result.members, []);
  assert.equal(await scalar("select md5(string_agg(to_jsonb(x)::text,',' order by x.id)) from (select id,status,reviewed_at from public.alerts) x"), before, 'read-only');
});

test('Supervisor sees only their team, with one row per active team member', async () => {
  const result = await progress('Khalid');
  assert.equal(result.scope, 'TEAM');
  assert.equal(result.team.name, 'Procurement Audit');
  assert.deepEqual(core(result.alerts), { unassigned: null, in_review: 5, reviewed: 1, assigned: 6 });
  assert.deepEqual(caseKeys(result.cases), [4, 1, 1, 0, 0, 1, 1, 1]);
  const rows = Object.fromEntries(result.members.map((m) => [m.name, [m.assigned, m.reviewed, m.remaining, m.open_cases, m.closed_cases, m.overdue_cases]]));
  assert.deepEqual(rows, { Faisal: [4, 1, 3, 1, 1, 1], Nawaf: [1, 0, 1, 2, 0, 0], Khalid: [1, 0, 1, 0, 0, 0], Idle: [0, 0, 0, 0, 0, 0] });
  assert.deepEqual(result.members.map((m) => m.name), ['Faisal', 'Khalid', 'Nawaf', 'Idle'], 'most remaining work first');
  assert.ok(!JSON.stringify(result).includes(users.Outsider), 'no other-team member');

  const other = await progress('Sultan');
  assert.equal(other.team.name, 'Vendor Compliance');
  assert.deepEqual(core(other.alerts), { unassigned: null, in_review: 1, reviewed: 0, assigned: 1 });
  assert.deepEqual(caseKeys(other.cases), [1, 1, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(other.members.map((m) => [m.name, m.assigned]), [['Outsider', 1], ['Sultan', 0]]);
  for (const id of [users.Faisal, users.Nawaf, users.Khalid]) assert.ok(!JSON.stringify(other).includes(id), 'no cross-team leakage');
});

test('Auditor sees only their own assigned alerts and assigned cases', async () => {
  const faisal = await progress('Faisal');
  assert.equal(faisal.scope, 'OWN');
  assert.deepEqual(core(faisal.alerts), { unassigned: null, in_review: 3, reviewed: 1, assigned: 4 });
  assert.deepEqual(caseKeys(faisal.cases), [2, 1, 0, 0, 0, 0, 1, 1], 'collaboration on another case is not counted');
  assert.deepEqual(faisal.members, []);
  const nawaf = await progress('Nawaf');
  assert.deepEqual(core(nawaf.alerts), { unassigned: null, in_review: 1, reviewed: 0, assigned: 1 });
  assert.deepEqual(caseKeys(nawaf.cases), [2, 0, 1, 0, 0, 1, 0, 0]);
  const idle = await progress('Idle');
  assert.deepEqual(core(idle.alerts), { unassigned: null, in_review: 0, reviewed: 0, assigned: 0 });
  assert.equal(idle.cases.total, 0);
});

test('inactive accounts, Supervisors without a team and direct callers are refused', async () => {
  await assert.rejects(progress('Lonely'), /Supervisor team not configured/);
  await db.query("update public.user_profiles set account_status='DISABLED' where id=$1", [users.Idle]);
  assert.equal(await scalar('select account_status from public.user_profiles where id=$1', [users.Idle]), 'DISABLED');
  await assert.rejects(progress('Idle'), /Work progress unavailable/);
  await assert.rejects(invoke('get_dashboard_work_progress', '40000000-0000-4000-8000-000000000099'), /Work progress unavailable/);
  await db.exec('set role authenticated');
  try { await assert.rejects(progress('Admin'), /permission denied/); }
  finally { await db.exec('reset role'); }
});
