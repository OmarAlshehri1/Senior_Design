// Reports use inclusive Riyadh calendar days and half-open instants on the wire.
const dayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' });
export function riyadhToday(now = new Date()) {
  const parts = Object.fromEntries(dayFormatter.formatToParts(now).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
export function initialReportPeriod(now = new Date()) {
  const today = riyadhToday(now);
  return { fromDate: today, toDate: today, startTime: '', endTime: '' };
}
function validDay(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const parsed = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day;
}
export function reportPeriodRequest({ fromDate, toDate, startTime = '', endTime = '' } = {}, now = new Date()) {
  if (!validDay(fromDate) || !validDay(toDate)) throw new TypeError('Choose valid From Date and To Date values.');
  if (fromDate > toDate) throw new TypeError('To Date must be on or after From Date.');
  const today = riyadhToday(now);
  if (fromDate > today || toDate > today) throw new TypeError('Future report dates are unavailable.');
  if ([startTime, endTime].some((value) => value && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value))) throw new TypeError('Choose valid Start Time and End Time values.');
  const start = new Date(`${fromDate}T${startTime || '00:00'}:00+03:00`);
  const end = new Date(new Date(`${toDate}T${endTime || '00:00'}:00+03:00`).getTime() + (endTime ? 0 : 86400000));
  if (end <= start) throw new TypeError('End Time must be after Start Time for the selected dates.');
  return { period_start: start.toISOString(), period_end: end.toISOString() };
}
export function reportPeriodLabel(start, end) {
  if (!start || !end) return 'All arrivals';
  const first = new Date(start), last = new Date(end);
  if (!Number.isFinite(first.getTime()) || !Number.isFinite(last.getTime())) return 'Period unavailable';
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', day: 'numeric', month: 'short', year: 'numeric' });
  const fullDays = clock.format(first) === '00:00' && clock.format(last) === '00:00';
  const inclusiveLast = fullDays ? new Date(last.getTime() - 1) : last;
  if (fullDays) return riyadhToday(first) === riyadhToday(inclusiveLast) ? day.format(first) : `${day.format(first)} – ${day.format(inclusiveLast)}`;
  return `${day.format(first)}, ${clock.format(first)} – ${day.format(last)}, ${clock.format(last)}`;
}

// Compact library labels preserve the exact saved interval; never substitute
// today's timezone/day or hide clock precision from historical UTC-day reports.
export function savedReportPeriodLabel(start, end) {
  if (!start || !end) return 'Period unavailable';
  const first = new Date(start), last = new Date(end);
  if (!Number.isFinite(first.getTime()) || !Number.isFinite(last.getTime()) || last <= first) return 'Period unavailable';
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', day: 'numeric', month: 'short', year: 'numeric' });
  const fullDays = [first, last].every((date) => clock.format(date) === '00:00:00' && date.getUTCMilliseconds() === 0);
  if (fullDays) return day.formatRange(first, new Date(last.getTime() - 1));
  const sameDay = riyadhToday(first) === riyadhToday(last);
  const showSeconds = [first, last].some((date) => date.getUTCSeconds() || date.getUTCMilliseconds());
  const time = (date) => clock.format(date).slice(0, showSeconds ? 8 : 5) + (date.getUTCMilliseconds() ? `.${String(date.getUTCMilliseconds()).padStart(3, '0')}` : '');
  return sameDay ? `${day.format(first)}, ${time(first)}–${time(last)}` : `${day.format(first)}, ${time(first)} – ${day.format(last)}, ${time(last)}`;
}
