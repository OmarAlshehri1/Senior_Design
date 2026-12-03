"""Report range boundaries, independent of the legacy UTC daily scheduler."""
from datetime import datetime, timedelta, timezone, time
from zoneinfo import ZoneInfo

RIYADH = ZoneInfo('Asia/Riyadh')


def normalize_report_period(start, end, *, now=None):
    if not start or not end or start.tzinfo is None or end.tzinfo is None or start.utcoffset() is None or end.utcoffset() is None:
        raise ValueError('Supply both timezone-aware report boundaries.')
    start, end = start.astimezone(timezone.utc), end.astimezone(timezone.utc)
    if end <= start:
        raise ValueError('The report end must be after its start.')
    today = (now or datetime.now(timezone.utc)).astimezone(RIYADH).date()
    tomorrow = datetime.combine(today + timedelta(days=1), time.min, RIYADH)
    if start >= tomorrow or end > tomorrow:
        raise ValueError('Future report dates are unavailable in Riyadh time.')
    return start, end
