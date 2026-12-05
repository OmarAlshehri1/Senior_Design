// 20261205120000_feed_vendor_report.sql: read-only vendor analysis for an uploaded source.
// Synthetic fixture only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReviewFixture } from './feed-review-fixture.mjs';

test('vendor report groups per vendor and currency with the summary report population and authorization', async () => {
  const { db, users, add } = await createReviewFixture();
  const rpc = async (sql, args) => {
    await db.exec('set role service_role');
    try { return (await db.query(sql, args)).rows[0].value; }
    finally { await db.exec('reset role'); }
  };
  const vendors = (actor = users.admin, start = null, end = null, source = 'SYNTHETIC-A') =>
    rpc('select read_feed_vendor_report($1,$2,$3,$4) value', [actor, source, start, end]);
  const summary = (actor = users.admin, start = null, end = null) =>
    rpc('select read_feed_summary_report($1,$2,$3,$4,null) value', [actor, 'SYNTHETIC-A', start, end]);
  try {
    const acme = { vendor_id: 'SYN-ACME', vendor_name: 'SYNTHETIC Acme' };
    await add(10, { currency: 'SAR', amount: '100.005', canonical: acme, riskScore: 20, riskLevel: 'LOW' });
    await add(11, { currency: 'SAR', amount: '300.00', canonical: acme, failure: 'duplicate_payment', riskScore: 60, riskLevel: 'MEDIUM' });
    await add(12, { currency: 'SAR', amount: '200.00', canonical: acme });
    await add(13, { currency: 'USD', amount: '5.00', canonical: acme, riskScore: 80, riskLevel: 'HIGH' });
    await add(14, { source: 'SYNTHETIC-B', currency: 'SAR', amount: '999.00', canonical: { vendor_id: 'SYN-ACME', vendor_name: 'PRIVATE OTHER SOURCE' } });

    const report = await vendors();
    assert.equal(report.scope, 'SOURCE');
    assert.equal(report.case_data_available, false);
    assert(!JSON.stringify(report).includes('PRIVATE OTHER SOURCE'));
    // Same population as the summary report: totals reconcile.
    const full = await summary();
    assert.equal(report.transactions, full.counts.transactions);
    assert.equal(report.vendors.reduce((sum, v) => sum + v.transactions, 0), full.counts.transactions);
    assert.equal(report.vendors.reduce((sum, v) => sum + v.flagged, 0), full.counts.failed_transactions);

    const sar = report.vendors.find((v) => v.vendor_id === 'SYN-ACME' && v.currency === 'SAR');
    assert.deepEqual({ ...sar }, {
      vendor_id: 'SYN-ACME', vendor_name: 'SYNTHETIC Acme', name_variants: 1, currency: 'SAR',
      transactions: 3, completed: 3, amounts_recorded: 3,
      total_amount: '600.01', average_amount: '200.00', min_amount: '100.01', max_amount: '300.00',
      scored: 2, high: 0, medium: 1, low: 1, unscored: 1, average_risk_score: '40.00', max_risk_score: '60.00', ai_scored: 0,
      flagged: 1, open_exceptions: 1, in_review: 0, closed_exceptions: 0, flagged_amount: '300.00',
    });
    // Currencies are never combined.
    const usd = report.vendors.find((v) => v.vendor_id === 'SYN-ACME' && v.currency === 'USD');
    assert.equal(usd.total_amount, '5.00'); assert.equal(usd.high, 1);
    assert.equal(report.vendor_count, new Set(report.vendors.map((v) => v.vendor_id)).size);

    // Period filter on receipt arrival, as in the summary report.
    const period = await vendors(users.admin, '2026-10-24T10:10:00Z', '2026-10-24T10:12:00Z');
    assert.equal(period.transactions, 2);
    assert.equal(period.vendors.find((v) => v.currency === 'SAR').transactions, 2);

    // A supervisor sees only reviewable exceptions, like the summary report.
    const supervisor = await vendors(users.supervisor);
    assert.equal(supervisor.scope, 'SUPERVISOR_REVIEW_QUEUE');
    assert.equal(supervisor.transactions, (await summary(users.supervisor)).counts.transactions);

    await assert.rejects(vendors(users.auditor), /denied/);
    await assert.rejects(vendors(users.admin, null, null, 'SYNTHETIC-B'), /denied/);
    await assert.rejects(vendors(users.admin, '2026-10-25T00:00:00Z', null), /Invalid report period/);
    const empty = await vendors(users.admin, '2030-01-01T00:00:00Z', '2030-01-02T00:00:00Z');
    assert.deepEqual(empty.vendors, []); assert.equal(empty.vendor_count, 0); assert.equal(empty.vendors_truncated, false);
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      try { await assert.rejects(db.query('select read_feed_vendor_report($1,$2)', [users.admin, 'SYNTHETIC-A']), /permission denied/); }
      finally { await db.exec('reset role'); }
    }
  } finally { await db.close(); }
});
