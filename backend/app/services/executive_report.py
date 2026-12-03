"""Business-facing projections of immutable, authorized report snapshots."""
from collections import Counter
from datetime import datetime, timezone
from app.services.report_periods import RIYADH

FINDING_LIMIT = 8
WORKFLOW_LIMIT = 8


def label(value):
    return str(value).replace('_', ' ').title() if value is not None else 'Not recorded'


def date_label(value):
    if not value:
        return 'Not recorded'
    try:
        return datetime.fromisoformat(str(value).replace('Z', '+00:00')).astimezone(RIYADH).strftime('%d %b %Y, %H:%M Riyadh')
    except ValueError:
        return 'Invalid recorded date'


def significant(document):
    linked = {a['transaction_id'] for a in document['evidence']['alerts']}
    linked.update(c['transaction_id'] for c in document['evidence']['cases'])
    rows = [t for t in document['evidence']['transactions'] if t['id'] in linked or
            t.get('risk_level') in ('HIGH', 'MEDIUM') or
            any(r.get('status') == 'FAILED' for r in t['rule_results'])]
    return sorted(rows, key=lambda t: (-{'HIGH': 3, 'MEDIUM': 2, 'LOW': 1}.get(t.get('risk_level'), 0),
                                       -float(t.get('risk_score') or 0), str(t['id'])))


def review_rows(document):
    # Genuine alert states only. EXPO overlay is deliberately never queried.
    return [{**a, 'review_activity': 'Demonstration' if document['data_context'] == 'DEMONSTRATION' else
             'Genuine workflow state; investigation outcome only where recorded'} for a in document['evidence']['alerts']]


def distributions(document):
    alerts = review_rows(document)
    reviews = Counter('Reviewed' if a['status'] == 'REVIEWED' else
                      'In progress' if a.get('assigned_auditor') else 'Outstanding' for a in alerts)
    return {
        'severity': dict(Counter(label(a.get('severity')) for a in alerts)),
        'reviews': dict(reviews),
        'cases': dict(Counter(label(c.get('status')) for c in document['evidence']['cases'])),
    }


def case_reference(case):
    return f"CASE-{int(case['case_number']):06}" if case.get('case_number') is not None else str(case.get('id', 'Not recorded'))


def overdue(case, as_of):
    if case.get('status') in ('CLOSED', 'RESOLVED'):
        return False
    if case.get('sla_status') == 'OVERDUE':
        return True
    try:
        return datetime.fromisoformat(case['sla_due_at'].replace('Z', '+00:00')) < datetime.fromisoformat(as_of.replace('Z', '+00:00'))
    except (KeyError, TypeError, ValueError):
        return False
