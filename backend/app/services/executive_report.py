"""Business-facing projections of immutable, authorized report snapshots."""
from collections import Counter
from datetime import datetime, timezone
import re
from app.services.report_periods import RIYADH

FINDING_LIMIT = 8
WORKFLOW_LIMIT = 8  # Legacy callers only; comprehensive exports have no row cap.


def transaction_reference(value):
    """Match the application's display-only payment/EXPO reference convention."""
    value = str(value or 'Not recorded')
    match = re.fullmatch(r'(?:PAY|EXPO-\d{8}|EXPO-SYN)-([0-9a-f]{16,})', value, re.I)
    return 'TR-' + match[1][:8].upper() if match else value


def short_reference(value):
    value = transaction_reference(value)
    return value if len(value) <= 22 else value[:8] + '…' + value[-4:]


def review_status(alert):
    state = alert.get('status')
    if state in ('REVIEWED', 'CLOSED'):
        return 'Reviewed'
    if state == 'IN_REVIEW':
        return 'In review'
    # Assignment alone is not evidence that work has started.
    return 'Awaiting review' if alert.get('assigned_auditor') or alert.get('assigned_auditor_id') else 'Unassigned'


def medium_high(document):
    return [t for t in significant(document) if t.get('risk_level') in ('HIGH', 'MEDIUM')]


def detailed_transactions(document):
    alerts, cases = {}, {}
    for a in review_rows(document):
        alerts.setdefault(a['transaction_id'], []).append(a)
    for c in document['evidence']['cases']:
        cases.setdefault(c['transaction_id'], []).append(c)
    return [{**t, 'alerts': alerts.get(t['id'], []), 'cases': cases.get(t['id'], [])}
            for t in medium_high(document)]


def employee_performance(document):
    """Scoped current workload; names never establish identity or reviewer credit.

    Assigned-completed counts describe an employee's assigned queue. Performed
    reviews use the distinct persisted reviewer identity. Older name-only saved
    snapshots remain visible as recorded ownership, with unknown role/team.
    """
    people = {}
    def person(row, prefix):
        name = row.get(prefix + '_name') if prefix == 'reviewer' else row.get('assigned_auditor')
        identifier = row.get(prefix + '_id')
        if not name and not identifier:
            return None
        # A name-only row cannot be merged into an identified employee.
        key = ('id', identifier) if identifier else ('recorded name', name)
        entry = people.setdefault(key, {'id': identifier, 'name': name or 'Name not recorded',
            'role': None, 'team': None, 'supervisor': None, 'assigned': 0, 'completed': 0,
            'performed': 0, 'cases': 0, 'cases_completed': 0})
        for target, field in [('role', prefix+'_role'), ('team', 'team_name'), ('supervisor', 'supervisor_name')]:
            value = row.get(field)
            if value:
                previous = entry.get(target)
                values = set(previous.split(' / ')) if previous else set()
                values.add(label(value) if target == 'role' else value)
                entry[target] = ' / '.join(sorted(values))
        return entry
    for a in review_rows(document):
        owner = person(a, 'assigned_auditor')
        if owner is not None:
            owner['assigned'] += 1
            owner['completed'] += review_status(a) == 'Reviewed'
        if review_status(a) == 'Reviewed':
            reviewer = person(a, 'reviewer')
            if reviewer is not None:
                reviewer['performed'] += 1
    for c in document['evidence']['cases']:
        owner = person(c, 'assigned_auditor')
        if owner is not None:
            owner['cases'] += 1
            owner['cases_completed'] += c['status'] in ('CLOSED', 'RESOLVED')
    for employee in people.values():
        employee['remaining'] = employee['assigned'] - employee['completed']
        employee['completion'] = employee['completed']/employee['assigned'] if employee['assigned'] else None
    return sorted(people.values(), key=lambda r: (-r['remaining'], -r['assigned'], r['name'], str(r['id'])))


def team_performance(document):
    groups = {}
    for kind, rows in [('reviews',review_rows(document)), ('cases',document['evidence']['cases'])]:
        for row in rows:
            key = (row.get('team_name') or 'Team not recorded',row.get('supervisor_name') or 'Supervisor not recorded')
            g=groups.setdefault(key,{'team':key[0],'supervisor':key[1],'assigned':0,'completed':0,'cases':0,'cases_completed':0})
            if kind=='reviews':
                g['assigned']+=1;g['completed']+=review_status(row)=='Reviewed'
            else:
                g['cases']+=1;g['cases_completed']+=row['status'] in ('CLOSED','RESOLVED')
    return sorted(groups.values(),key=lambda r:(r['team'],r['supervisor']))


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
    rows=[]
    for a in document['evidence']['alerts']:
        row={**a, 'review_activity': 'Demonstration' if document['data_context'] == 'DEMONSTRATION' else
             'Genuine workflow state; investigation outcome only where recorded'}
        if a.get('status') not in ('REVIEWED','CLOSED'):
            for key in ('reviewer_id','reviewer_name','reviewer_role','reviewed_at','review_outcome'):
                row[key]=None
        rows.append(row)
    return rows


def distributions(document):
    alerts = review_rows(document)
    reviews = Counter(review_status(a) for a in alerts)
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
