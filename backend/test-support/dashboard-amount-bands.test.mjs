// get_dashboard_amount_bands: read-only, Admin/Supervisor only, bands by saved risk level.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { readFile, readdir } from 'node:fs/promises';

const require = createRequire(process.env.PGLITE_PACKAGE_JSON || import.meta.url);
const { PGlite } = await import(pathToFileURL(require.resolve('@electric-sql/pglite')));
const { pgcrypto } = await import(pathToFileURL(require.resolve('@electric-sql/pglite/contrib/pgcrypto')));
const db = new PGlite({ extensions: { pgcrypto } });
after(() => db.close());
await db.exec("create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}'::jsonb)");
const directory = new URL('../migrations/', import.meta.url);
for (const file of (await readdir(directory)).filter(n => n.endsWith('.sql')).sort()) {
  await db.exec(await readFile(new URL(file, directory), 'utf8'));
}
const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const [admin, supervisor, auditor] = ['20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000003'];
for (const [index, id] of [admin, supervisor, auditor].entries()) {
  await db.query('insert into auth.users(id,email) values($1,$2)', [id, `bands${index}@example.test`]);
  await db.query("update public.user_profiles set role=$2,account_status='ACTIVE' where id=$1", [id, ['ADMIN', 'SUPERVISOR', 'AUDITOR'][index]]);
}
const dataset = await scalar(`insert into public.primary_datasets(dataset_key,label,source_schema,currency,expected_rows,expected_amount,expected_vendors,
  source_sha256,model_version,model_sha256,model_bucket,model_object,model_threshold,scored_at,provenance)
  values('bands-test','Synthetic Payments','PAYMENTS_SIMULATION_WORKBOOK','USD',3,250250,1,
  repeat('b',64),'payments-primary-no-calendar-1.0.0',repeat('a',64),'private-models','test.joblib',99.51,clock_timestamp(),'{"registry_basis":"SIMULATION_WORKBOOK"}') returning id`);
await db.query("insert into public.approved_vendors(dataset_id,vendor_id,vendor_name,source_reference) values($1,'V-1','Test Vendor','synthetic fixture')", [dataset]);
const rows = [
  // Persisted results are internally consistent: risk = 60% rule + 40% AI (scaled by 100).
  { id: 'b-low', source_row: 2, amount: 100, primary_rule_mask: 0, primary_rule_scaled: 0, primary_ai_scaled: 5000, primary_risk_scaled: 2000 },
  { id: 'b-medium', source_row: 3, amount: 150, primary_rule_mask: 6, primary_rule_scaled: 4000, primary_ai_scaled: 10000, primary_risk_scaled: 6400 },
  { id: 'b-large', source_row: 4, amount: 250000, primary_rule_mask: 7, primary_rule_scaled: 6000, primary_ai_scaled: 10000, primary_risk_scaled: 7600 },
].map((r) => ({ ...r, transaction_timestamp: '2026-10-01T12:00:00Z', vendor_id: 'V-1', vendor_name: 'Test Vendor',
  invoice_number: `INV-${r.id}`, currency: 'USD', created_by: 'a', approved_by: 'b', approver_role: 'SUPERVISOR', approval_limit: 100,
  completeness_status: 'PARTIAL', missing_fields: ['category'], primary_duplicate_count: 0, primary_window_count: 0, primary_window_total: r.amount, primary_raw_severity: 0.6 }));
await scalar('select public.import_primary_payment_batch($1::smallint,0,$2::jsonb)', [dataset, JSON.stringify(rows)]);
await scalar('select public.seal_primary_dataset($1::smallint)', [dataset]);
await scalar('select public.activate_primary_dataset($1::smallint,0::smallint)', [dataset]);

test('bands count saved risk levels of the active dataset and exclude other currencies', async () => {
  // Application-created rows: one scored live payment and one SAR payment (excluded, never combined).
  await db.query("insert into public.transactions(id,amount,currency,completeness_status,dataset_id) values('live-1',7500,'USD','COMPLETE',$1),('live-sar',500,'SAR','COMPLETE',$1)", [dataset]);
  await db.query("insert into public.transaction_risk_scores(transaction_id,scoring_version,rule_evaluation_version,anomaly_model_version,rule_score,ai_score,risk_score,risk_level) values('live-1','1.0.0','1.0.0','m',80,90,84,'HIGH')");
  const before = await scalar('select count(*)::int from public.transactions');
  const result = await scalar('select public.get_dashboard_amount_bands($1::uuid)', [admin]);
  assert.equal(result.currency, 'USD');
  assert.equal(result.excluded_other_currency, 1);
  const byLower = Object.fromEntries(result.bands.map((band) => [Number(band.lower), band]));
  assert.deepEqual(result.bands.map((band) => Number(band.lower)), [0, 1000, 5000, 10000, 50000, 100000]);
  assert.deepEqual([byLower[0].transactions, byLower[0].low, byLower[0].medium, byLower[0].high], [2, 1, 1, 0]);
  assert.deepEqual([byLower[5000].transactions, byLower[5000].high], [1, 1], 'a live payment uses its latest saved risk level');
  assert.deepEqual([byLower[100000].transactions, byLower[100000].high], [1, 1]);
  for (const band of result.bands) assert.equal(band.low + band.medium + band.high + band.unscored, band.transactions);
  assert.equal(await scalar('select count(*)::int from public.transactions'), before, 'read-only');
  assert.equal((await scalar('select public.get_dashboard_amount_bands($1::uuid)', [supervisor])).bands.length, 6);
});

test('Auditors and unprivileged roles cannot read organization bands', async () => {
  await assert.rejects(db.query('select public.get_dashboard_amount_bands($1::uuid)', [auditor]), /Organization analytics unavailable/);
  await db.exec('set role authenticated');
  try { await assert.rejects(db.query('select public.get_dashboard_amount_bands($1::uuid)', [admin]), /permission denied/); }
  finally { await db.exec('reset role'); }
});
