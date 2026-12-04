// 20261205090000_business_time_reassessment_history.sql: business-time reassessment history.
// Synthetic fixture only. Simulated-clock snapshots must equal the pre-migration definition.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createReviewFixture} from './feed-review-fixture.mjs';

const POLICY = (approver, limit) => ({approver_id:approver,currency:'SAR',limit,valid_from:'2026-01-01T00:00:00+03:00',
  valid_to:'2026-07-03T00:00:00+03:00',reference:`SYNTHETIC policy ${approver}`});
const BUSINESS = {schema_version:'1.0',time_basis:'BUSINESS_EVENT_TIME',actor_namespace:'SYN:actors',actor_case_insensitive:true,
  approval_policies:[POLICY('Sarah',10000),POLICY('Khalid',100000)],invoice_splitting_mode:'ALL_PAYMENTS'};
const SIMULATED = {schema_version:'1.0',time_basis:'SIMULATED_ARRIVAL_TIME',invoice_splitting_mode:'ALL_PAYMENTS',
  approval_policies:[{approver_id:'Sarah',currency:'USD',limit:'10000',valid_from:'2026-01-01T00:00:00Z',reference:'SYNTHETIC usd policy'}]};

async function scenario() {
  const fixture = await createReviewFixture();
  const {db, users, add} = fixture;
  const ns = {vendor_namespace:'SYN:vendors'};
  const sar = (i, amount, ts, extra={}) => add(100+i, {amount, currency:'SAR', identityContext:ns,
    receivedAt:new Date(Date.UTC(2026,11,4,16,57,i)).toISOString(),
    canonical:{vendor_id:'VND-1',invoice_number:`INV-${i}`,timestamp:ts,created_by:'Ahmed',approved_by:'Sarah',...extra}});
  // Older USD rows in other namespaces with missing vendors: must not block SAR completeness.
  await add(90,{amount:'50.00',currency:'USD',identityContext:{vendor_namespace:'OTHER'},canonical:{vendor_id:null}});
  await add(91,{amount:'60.00',currency:'USD',identityContext:{},canonical:{vendor_id:null}});
  const ids = {
    part1: await sar(1,'8000.00','2026-02-01T09:00:00Z'),
    part2: await sar(2,'9000.00','2026-02-01T10:00:00Z'),
    otherApprover: await sar(3,'7000.00','2026-02-01T09:30:00Z',{approved_by:'Khalid'}),
    aboveLimit: await sar(4,'25000.00','2026-02-01T11:00:00Z'),
    // Duplicate pair received in reverse business order: the later payment is the duplicate.
    duplicate: await sar(5,'4321.00','2026-03-05T12:00:00Z',{invoice_number:'DUP-1'}),
    original: await sar(6,'4321.00','2026-03-01T12:00:00Z',{invoice_number:'DUP-1'}),
  };
  for (const [version, configuration] of [['syn-business',BUSINESS],['syn-simulated',SIMULATED]])
    await db.query('insert into feed_audit_contexts(source_id,version,configuration) values($1,$2,$3)',['SYNTHETIC-A',version,JSON.stringify(configuration)]);
  const request = async (version, transaction) => {
    const batch = (await db.query(`insert into feed_assessment_batches(source_id,context_version,actor_id,reason,request_key,request_fingerprint)
      values('SYNTHETIC-A',$1,$2,'SYNTHETIC',gen_random_uuid(),repeat('f',64)) returning id`,[version,users.admin])).rows[0].id;
    const revision = 1 + Number((await db.query('select count(*) n from feed_assessment_requests where transaction_id=$1',[transaction])).rows[0].n);
    return (await db.query(`insert into feed_assessment_requests(batch_id,transaction_id,source_id,context_version,revision)
      values($1,$2,'SYNTHETIC-A',$3,$4) returning id`,[batch,transaction,version,revision])).rows[0].id;
  };
  const snapshot = async (id, fn='feed_assessment_snapshot') => (await db.query(`select public.${fn}($1) s`,[id])).rows[0].s;
  return {...fixture, ids, request, snapshot};
}

test('business-time history ignores other currencies and applies the refined duplicate and splitting definitions', async () => {
  const {db, ids, request, snapshot} = await scenario();
  try {
    const history = async (id) => (await snapshot(await request('syn-business', id))).history;
    const part2 = await history(ids.part2);
    // Only the base fixture's unknown-currency row (it could be SAR) counts; USD/EUR rows never do.
    const unknown = Number((await db.query("select count(*) n from feed_transactions where source_id='SYNTHETIC-A' and currency is null")).rows[0].n);
    assert.equal(unknown, 1);
    assert.equal(part2.incomplete_duplicate_count, unknown);
    assert.equal(part2.incomplete_window_count, unknown);    assert.equal(part2.history_basis, 'BUSINESS_TIME_SAME_CURRENCY_V1');
    // Same requester, approver and vendor, each <= 10,000 SAR, within 24h; the Khalid-approved payment is excluded.
    assert.deepEqual(part2.invoice_splitting_context, {historical_transaction_count:1,window_total_amount:'17000.00',
      calculation_basis:'SAME_REQUESTER_APPROVER_VENDOR_AT_OR_BELOW_LIMIT_24H'});
    assert.equal((await history(ids.part1)).invoice_splitting_context.historical_transaction_count, 0);
    // Above the approver's limit: an approval-limit finding, never a splitting candidate.
    assert.deepEqual((await history(ids.aboveLimit)).invoice_splitting_context.historical_transaction_count, 0);
    assert.equal((await history(ids.aboveLimit)).invoice_splitting_context.window_total_amount, '25000.00');
    assert.equal((await history(ids.duplicate)).duplicate_payment_count, 1);
    assert.equal((await history(ids.original)).duplicate_payment_count, 0);
  } finally { await db.close(); }
});

test('simulated-clock snapshots are identical to the pre-migration definition', async () => {
  const {db, ids, request, snapshot} = await scenario();
  try {
    const rollback = await readFile(new URL('../scripts/expo_seed/rollback_20261205090000_feed_assessment_snapshot.sql', import.meta.url), 'utf8');
    await db.exec(rollback.replace('FUNCTION public.feed_assessment_snapshot(', 'FUNCTION public.feed_assessment_snapshot_before(')
      .replace(/revoke all on function public\.feed_assessment_snapshot\(uuid\)[^;]*;/, ''));
    for (const id of Object.values(ids)) {
      const req = await request('syn-simulated', id);
      assert.deepEqual(await snapshot(req), await snapshot(req, 'feed_assessment_snapshot_before'));
    }
  } finally { await db.close(); }
});
