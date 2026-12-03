import { riyadhToday } from './reportPeriod.js';

export default function ReportPeriodFields({ value, onChange, disabled = false }) {
  const update = (key, next) => onChange({ ...value, [key]: next });
  const today = riyadhToday();
  return <div className="report-period-fields">
    <div className="report-date-fields">
      <label className="field"><span className="field-label">From Date</span><input type="date" name="fromDate" required max={today} value={value.fromDate ?? ''} disabled={disabled} onChange={(event) => update('fromDate', event.target.value)} /></label>
      <label className="field"><span className="field-label">To Date</span><input type="date" name="toDate" required max={today} value={value.toDate ?? ''} disabled={disabled} onChange={(event) => update('toDate', event.target.value)} /></label>
    </div>
    <details className="report-time-range inline-disclosure">
      <summary>Time range (optional)</summary>
      <div className="report-time-fields">
        <label className="field"><span className="field-label">Start Time</span><input type="time" name="startTime" value={value.startTime ?? ''} disabled={disabled} onChange={(event) => update('startTime', event.target.value)} /></label>
        <label className="field"><span className="field-label">End Time</span><input type="time" name="endTime" value={value.endTime ?? ''} disabled={disabled} onChange={(event) => update('endTime', event.target.value)} /></label>
      </div>
      <p className="report-document-note">Blank times include the full selected days. A specified End Time is exclusive.</p>
    </details>
    <p className="report-period-zone">Riyadh time (UTC+3)</p>
  </div>;
}
