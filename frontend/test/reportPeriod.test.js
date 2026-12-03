import {test} from 'node:test';
import assert from 'node:assert/strict';
import {riyadhToday,reportPeriodRequest,reportPeriodLabel,savedReportPeriodLabel} from '../src/reports/reportPeriod.js';
const now=new Date('2026-12-03T08:00:00Z');
test('Riyadh calendar dates serialize full single, weekly and monthly ranges without browser timezone drift',()=>{
 assert.equal(riyadhToday(new Date('2026-12-02T22:30:00Z')),'2026-12-03');
 for(const [fromDate,toDate,start,end] of [
  ['2026-11-15','2026-11-15','2026-11-14T21:00:00.000Z','2026-11-15T21:00:00.000Z'],
  ['2026-11-09','2026-11-15','2026-11-08T21:00:00.000Z','2026-11-15T21:00:00.000Z'],
  ['2026-11-01','2026-11-30','2026-10-31T21:00:00.000Z','2026-11-30T21:00:00.000Z']]){
  assert.deepEqual(reportPeriodRequest({fromDate,toDate},now),{period_start:start,period_end:end});
 }
 assert.equal(reportPeriodLabel('2026-10-31T21:00:00Z','2026-11-30T21:00:00Z'),'1 Nov 2026 – 30 Nov 2026');
});
test('compact saved periods retain inclusive days and exact historical clock bounds',()=>{
 assert.match(savedReportPeriodLabel('2026-10-31T21:00:00Z','2026-11-30T21:00:00Z'),/1.*30 Nov 2026/);
 assert.equal(savedReportPeriodLabel('2026-10-03T00:00:00Z','2026-10-04T00:00:00Z'),'3 Oct 2026, 03:00 – 4 Oct 2026, 03:00');
 assert.equal(savedReportPeriodLabel('2026-10-03T06:00:00Z','2026-10-03T14:00:00Z'),'3 Oct 2026, 09:00–17:00');
 assert.match(savedReportPeriodLabel('2026-10-02T21:00:01Z','2026-10-03T21:00:00Z'),/00:00:01/);
 assert.equal(savedReportPeriodLabel('invalid','invalid'),'Period unavailable');
});
test('optional clock bounds, future days and invalid dates are validated before a request',()=>{
 assert.deepEqual(reportPeriodRequest({fromDate:'2026-11-15',toDate:'2026-11-16',startTime:'09:30',endTime:'17:00'},now),{period_start:'2026-11-15T06:30:00.000Z',period_end:'2026-11-16T14:00:00.000Z'});
 for(const change of [{fromDate:'2026-02-30'},{toDate:'2026-11-14'},{fromDate:'2099-01-01',toDate:'2099-01-01'},{startTime:'24:00'},{startTime:'17:00',endTime:'09:00'}]){
  assert.throws(()=>reportPeriodRequest({fromDate:'2026-11-15',toDate:'2026-11-15',...change},now));
 }
 assert.deepEqual(reportPeriodRequest({fromDate:'2026-12-03',toDate:'2026-12-03'},now),{period_start:'2026-12-02T21:00:00.000Z',period_end:'2026-12-03T21:00:00.000Z'},'the full current day is valid');
});
