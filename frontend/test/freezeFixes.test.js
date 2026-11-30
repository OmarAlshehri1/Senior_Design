import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Dashboard uses the live transaction dialog and removes the former fixture', async () => {
  const source = await readFile(
    new URL('../src/pages/Dashboard.jsx', import.meta.url),
    'utf8'
  );

  assert.match(source, /Run live transaction/);
  assert.match(source, /canRunLiveTransaction\(effectiveRole\)/);
  assert.match(source, /LiveTransactionDialog/);
  assert.doesNotMatch(source, /TEMPORARY_TRANSACTIONS|temporaryTimer|900|Real-time test/);
  assert.doesNotMatch(source, /simulateNewTransaction|localStorage|sessionStorage|\.post\(|\.patch\(|\.put\(/);
});

test('vendor profile renders authoritative records, decisions, and monitoring history', async () => {
  const source = await readFile(
    new URL('../src/pages/VendorProfile.jsx', import.meta.url),
    'utf8'
  );

  assert.match(source, /vendorsService\.getVendor/);
  assert.match(source, /Related audit records/);
  assert.match(source, /Monitoring history/);
  assert.match(source, /reviewVendorWatchlistRequest/);
  assert.doesNotMatch(source, /sections are unavailable/);
  assert.doesNotMatch(source, /role="tab"/);
});
