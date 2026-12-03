import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoMapUpload, detectNumberFormat, detectTimeFormat } from '../src/services/companyImportAutoMap.js';
import { createImportMapping } from '../src/services/companyImportMapping.js';
import { uploadedRiskModel } from '../src/workspace/uploadedModels.js';

// Headers and first row of the SME Retail Expenses workbook (local timestamps, SAR amounts).
const sme = {
  columns: ['transaction_id', 'timestamp', 'branch', 'vendor_id', 'vendor_name', 'expense_category', 'invoice_number', 'amount_sar',
    'created_by', 'created_by_role', 'approved_by', 'approved_by_role', 'payment_method', 'violation_type', 'is_anomaly'],
  sample: [{ row: 2, record: { transaction_id: 'EXP-2026-006253', timestamp: '2026-02-09 23:28:00', amount_sar: '3921', vendor_id: 'VND-109' } },
    { row: 3, record: { transaction_id: 'EXP-2026-004685', timestamp: '2026-05-24 02:18:00', amount_sar: '5131.1400000000003', vendor_id: 'VND-110' } }],
};

test('SME workbook maps automatically with a declared time zone and no guessed currency values', () => {
  const result = autoMapUpload(sme, { sourceId: 'acme', timeZone: 'Asia/Riyadh' });
  assert.equal(result.ready, true);
  assert.equal(result.identity, 'transaction_id');
  assert.deepEqual(result.columns, { timestamp: 'timestamp', amount: 'amount_sar', vendor_id: 'vendor_id', vendor_name: 'vendor_name',
    invoice_number: 'invoice_number', created_by: 'created_by', approved_by: 'approved_by', approver_role: 'approved_by_role', category: 'expense_category' });
  const mapping = createImportMapping(result.columns, result.settings);
  assert.deepEqual(mapping.fields.timestamp.time, { precision: 'instant', format: '%Y-%m-%d %H:%M:%S', timezone: 'Asia/Riyadh' });
  assert.deepEqual(mapping.supported_currencies, ['SAR'], 'currency named in the amount header');
  assert.equal(mapping.amount_currency, 'SAR', 'the declared heading currency reaches backend validation');
  assert.equal(mapping.fields.currency, undefined, 'no currency column is invented');
  assert.equal(mapping.vendor_namespace, 'acme:file-vendors');
  assert.equal(mapping.actor_namespace, 'acme:file-actors');
  // Without a known time zone, local date-times cannot be imported safely.
  assert.equal(autoMapUpload(sme, { sourceId: 'acme', timeZone: '' }).ready, false);
});

test('an explicit currency column takes precedence over the amount heading', () => {
  const result = autoMapUpload({ ...sme, columns: [...sme.columns, 'currency'] }, { sourceId: 'acme', timeZone: 'Asia/Riyadh' });
  const mapping = createImportMapping(result.columns, result.settings);
  assert.deepEqual(mapping.fields.currency, { path: ['currency'] });
  assert.equal(mapping.amount_currency, undefined);
});

test('saved mappings are reused first; unknown columns require review instead of a guess', () => {
  const profile = { name: 'Payments v1', identity_column: 'SOURCE_ROW', mapping: { schema_version: '1.0', supported_currencies: ['USD'], actor_namespace: null, vendor_namespace: null,
    fields: { amount: { path: ['AMOUNT'], number: { decimal_separator: '.', thousands_separator: null } }, timestamp: { path: ['CHECK DATE'], time: { format: '%m/%d/%Y', precision: 'date' } } } } };
  const saved = autoMapUpload({ columns: ['SOURCE_ROW', 'AMOUNT', 'CHECK DATE'], sample: [] }, { profiles: [profile] });
  assert.equal(saved.ready, true); assert.equal(saved.origin, 'saved'); assert.equal(saved.identity, 'SOURCE_ROW');
  assert.equal(autoMapUpload({ columns: ['AMOUNT', 'OTHER'], sample: [] }, { profiles: [profile] }).origin, 'automatic', 'a profile is reused only when all its columns exist');
  const unknown = autoMapUpload({ columns: ['Col A', 'Col B'], sample: [] });
  assert.equal(unknown.ready, false); assert.match(unknown.reason, /identifies each transaction/);
  assert.equal(autoMapUpload({ columns: ['Reference', 'Amount', 'Date'], sample: [{ record: { Date: 'yesterday', Amount: '1' } }] }).ready, false);
});

test('date and number formats are detected only when every sample agrees', () => {
  assert.deepEqual(detectTimeFormat(['2026-01-02T10:00:00Z', '2026-01-03T10:00:00+03:00']), { timeFormat: 'iso8601', timezone: '' });
  assert.deepEqual(detectTimeFormat(['2026-01-02']), { timeFormat: '%Y-%m-%d', timezone: '' });
  assert.deepEqual(detectTimeFormat(['01/31/2026', '02/01/2026']), { timeFormat: '%m/%d/%Y', timezone: '' });
  assert.deepEqual(detectTimeFormat(['31/01/2026']), { timeFormat: '%d/%m/%Y', timezone: '' });
  assert.equal(detectTimeFormat(['2026-01-02', '01/31/2026']), null);
  assert.deepEqual(detectNumberFormat(['1,234.50', '12.00']), { decimal: '.', thousands: ',' });
  assert.deepEqual(detectNumberFormat(['1.234,50']), { decimal: ',', thousands: '.' });
  assert.equal(detectNumberFormat(['12 USD']), null);
});

test('uploaded risk model aggregates only saved results; unscored rows stay unscored', () => {
  const model = uploadedRiskModel([
    { id: 'a', risk_score: 80, risk_level: 'HIGH', amount: '500', currency: 'SAR', processing_status: 'COMPLETED', coverage: { evaluated: 5, total: 5 } },
    { id: 'b', risk_score: 20, risk_level: 'LOW', amount: '7000', currency: 'SAR', processing_status: 'COMPLETED', coverage: { evaluated: 3, total: 5 } },
    { id: 'c', risk_score: null, risk_level: null, amount: '120000', currency: 'SAR', processing_status: 'COMPLETED', coverage: { evaluated: 0, total: 5 } },
    { id: 'd', risk_score: null, amount: '10', currency: 'USD', processing_status: 'QUEUED' },
  ]);
  assert.deepEqual(model.riskCounts, { low: 1, medium: 0, high: 1 });
  assert.equal(model.average, 50);
  assert.deepEqual(model.coverage, { totalTransactions: 4, fullyEvaluated: 1, partiallyEvaluated: 1, notEvaluated: 2 });
  assert.equal(model.bands.currency, 'SAR'); assert.equal(model.bands.excluded_other_currency, 1, 'currencies are never combined');
  assert.deepEqual(model.bands.bands.map((band) => [band.transactions, band.high, band.low, band.unscored]), [[1, 1, 0, 0], [0, 0, 0, 0], [1, 0, 1, 0], [0, 0, 0, 0], [0, 0, 0, 0], [1, 0, 0, 1]]);
  assert.equal(uploadedRiskModel([]).average, null);
});
