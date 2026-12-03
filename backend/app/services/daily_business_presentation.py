"""Readable management summaries derived only from a saved report snapshot."""
from collections import Counter
from datetime import datetime, timezone
from decimal import Decimal
from html import escape
from app.services.report_periods import RIYADH


ISSUE_LABELS = {
    'invoice_splitting': 'Related invoices needing review',
    'duplicate_payment': 'Possible duplicate payments',
    'ghost_vendors': 'Supplier details needing checks',
    'segregation_of_duties': 'Approvals needing a second person',
    'approval_limits': 'Payments above approval limits',
}

ISSUE_ACTIONS = {
    'invoice_splitting': 'Check whether related invoices should have been approved together.',
    'duplicate_payment': 'Compare invoices and payment records to check whether a payment was repeated.',
    'ghost_vendors': 'Confirm the supplier is registered and active before making further payments.',
    'segregation_of_duties': 'Check that a different authorized person approved the transaction.',
    'approval_limits': 'Check that the approver had permission to approve this amount.',
}


def readable_date(value, *, include_time=False):
    date = datetime.fromisoformat(value.replace('Z', '+00:00')).astimezone(RIYADH)
    return date.strftime('%d %B %Y, %H:%M Riyadh' if include_time else '%d %B %Y (Riyadh)')


def money(value):
    return f'{Decimal(str(value)):,.2f}'


def amount_label(totals):
    return '; '.join(f"{row['currency']} {money(row['amount'])}" for row in totals) or 'No recorded amounts'


def supplier_rows(document):
    """Separate currencies; never add different currencies or unknown amounts."""
    groups = {}
    for t in document['evidence']['transactions']:
        key = (t.get('vendor_name') or 'Supplier not recorded', t.get('currency') or 'Not recorded')
        row = groups.setdefault(key, {'supplier': key[0], 'currency': key[1], 'count': 0,
                                      'amount': Decimal(0), 'missing': 0, 'high': 0})
        row['count'] += 1
        row['high'] += t.get('risk_level') == 'HIGH'
        if t.get('amount') is None or not t.get('currency'):
            row['missing'] += 1
        else:
            row['amount'] += Decimal(str(t['amount']))
    return [groups[key] for key in sorted(groups)]


def chart_values(document, kind):
    if kind == 'issues':
        return {ISSUE_LABELS.get(r['key'], r['name']): r['failed'] for r in document['rules']}
    m = document['metrics']
    values = {label.title() + ' risk': count for label, count in m['risk_distribution'].items()}
    # Classification, not score presence, determines this chart's remainder.
    remainder = m['total_transactions'] - sum(values.values())
    if remainder:
        values['Not yet rated'] = remainder
    return values


def render_daily_overview(report):
    from app.services.executive_report import (significant, distributions, review_rows, date_label,
        label, case_reference, overdue, FINDING_LIMIT, WORKFLOW_LIMIT)
    d, e = report['document'], lambda value: escape(str(value), quote=True)
    m = d['metrics']
    evidence = d['evidence']
    groups = distributions(d)
    alerts = review_rows(d)
    findings = significant(d)
    def short(value, limit=100):
        value = str(value) if value is not None else 'Not recorded'
        return value if len(value) <= limit else value[:limit-1] + '…'
    def p(value):
        return f'<p>{e(value)}</p>'
    def table(headers, rows):
        return '<table><thead><tr>' + ''.join(f'<th>{e(h)}</th>' for h in headers) + '</tr></thead><tbody>' + ''.join(
            '<tr>' + ''.join(f'<td>{e(v)}</td>' for v in row) + '</tr>' for row in rows) + '</tbody></table>'
    def chart(kind, values):
        if not values or (kind != 'trend' and not sum(values.values())):
            return p('No recorded observations for this chart.')
        maximum = max(1, *values.values())
        return (f'<section><div class="bars" data-chart="{kind}" role="img" aria-label="{e("; ".join(f"{k}: {v}" for k,v in values.items()))}">' +
            ''.join(f'<div>{e(k)}: {v}<span style="width:{v*100/maximum:.2f}%"></span></div>' for k,v in values.items()) + '</div></section>')
    completed = sum(a['status'] == 'REVIEWED' for a in alerts)
    cases = sorted(evidence['cases'], key=lambda c: (not overdue(c,d['as_of']), c.get('status') == 'CLOSED', str(c.get('case_number', c.get('id')))))
    content = '<h1>Business Audit Report</h1>' + p(short(d['organization_name'], 130))
    content += p(f"Reporting period: {date_label(d['period_start'])} to {date_label(d['period_end'])} (exclusive)")
    content += p('Prepared for: ' + short(d['recipient']))
    dataset = d.get('dataset') or {}
    content += p(f"Source: {short(dataset.get('label') or 'Connected data')} | Scope: {d.get('team_name') or label(d['scope'])} | {label(d['data_context'])}")
    if dataset.get('source_schema') == 'PAYMENTS_SIMULATION_WORKBOOK':
        content += p('Simulation-enriched source: actors, limits and vendor references are simulated. AI scores are pattern ranks, not fraud probabilities.')
    if not m['total_transactions']:
        content += p('No transactions were recorded in this authorized reporting period. No assurance conclusion can be drawn.')
    content += '<h2>Executive summary</h2>'
    content += table(['Measure', 'Value', 'Measure', 'Value'], [
        ['Transactions analyzed', m['total_transactions'], 'Evaluation coverage', f"{m['coverage_percent']}%" if m['coverage_percent'] is not None else 'Not applicable'],
        ['High / Medium / Low', ' / '.join(str(m['risk_distribution'][k]) for k in ('HIGH','MEDIUM','LOW')), 'Not scored', m['unscored_transactions']],
        ['Total alerts', len(alerts), 'Reviews completed' + (' (demo)' if d['data_context']=='DEMONSTRATION' else ''), completed],
        ['Reviews remaining', len(alerts)-completed, 'Cases requiring attention', sum(c['status'] != 'CLOSED' for c in cases)]])
    content += p('Recorded transaction values by currency: ' + amount_label(m['amount_totals']))
    if not m['total_transactions']:
        return content + '<h2>Scope and limitations</h2>' + p('No transactions, alerts or related cases fall within this saved authorized period. Evaluation coverage is not applicable. No assurance conclusion can be drawn.') + p('Demonstration only: these figures use test data.' if d['data_context']=='DEMONSTRATION' else 'Data provenance: '+label(d['data_context'])) + p('Draft - please review before sharing. Detailed records and checks are available in the Excel download.')
    content += '<h2>Risk overview</h2>' + chart('risk', chart_values(d,'risk'))
    content += '<h3>Alert severity breakdown</h3>' + chart('severity', groups['severity']) if groups['severity'] else p('No alerts recorded in this reporting period.')
    content += p('Risk scores prioritize review; transaction amounts are not confirmed losses. Unscored records are not low risk.')
    content += '<h2>Risk analysis and controls</h2>'
    content += '<h3>Issues identified</h3>' + chart('issues', chart_values(d,'issues')) if any(r['failed'] for r in d['rules']) else p('No control failures recorded.')
    content += '<h3>Review status distribution</h3>' + chart('reviews', groups['reviews']) if groups['reviews'] else ''
    content += '<h3>Case status distribution</h3>' + chart('cases', groups['cases']) if groups['cases'] else ''
    content += '<h3>Management focus</h3>'
    if any(r['not_evaluated'] for r in d['rules']):
        content += p(f"Checks were incomplete: {m['evaluated_transactions']} of {m['total_transactions']} transactions had at least one executed control. Coverage does not imply every control was evaluated.")
    else:
        content += p(f"Evaluation coverage: all five controls were executed for each of the {m['total_transactions']} transactions in scope.")
    trend = {row['date']: float(row['average_risk_score']) for row in d.get('risk_trend', [])}
    if len(trend) >= 2:
        content += '<h3>Risk trend by transaction date</h3>' + chart('trend', trend) + p('Average stored risk score for each Riyadh transaction date, using classifications at extraction; this does not reconstruct historical period-end scores.')
    else:
        content += p('At least two scored transaction dates are needed for a risk trend. No trend is inferred.')
    content += '<h2>Significant audit findings</h2>'
    content += p(f"Showing {min(FINDING_LIMIT,len(findings))} of {len(findings)} eligible transactions, prioritized by risk level, score and reference. All {len(findings)} are available in the detailed Excel export. Normal transactions are aggregated. Long labels are shortened here; complete values are in Excel.")
    by_tx = {}
    for alert in alerts:
        by_tx.setdefault(alert['transaction_id'], []).append(alert)
    rows = []
    for t in findings[:FINDING_LIMIT]:
        linked = by_tx.get(t['id'], [])
        controls = ', '.join(r.get('rule_name') or label(r.get('rule_key')) for r in t['rule_results'] if r.get('status')=='FAILED') or 'No failed control recorded'
        review = '; '.join(f"{label(a['status'])} / {a.get('assigned_auditor') or 'Unassigned'} / {a.get('review_outcome') or 'Outcome not recorded'}" for a in linked) or 'No linked alert'
        rows.append([short(t['id'],48), short(t.get('vendor_name'),55), f"{t.get('currency') or 'Unspecified'} {money(t['amount']) if t.get('amount') is not None else 'Not recorded'}", f"{label(t.get('risk_level'))} / {t.get('risk_score') if t.get('risk_score') is not None else 'Not scored'}", short(controls,110), short(review,120)])
    content += table(['Transaction','Vendor','Amount','Risk / score','Failed controls','Review / auditor / outcome'], rows) if rows else p('No significant findings in this reporting period.')
    content += '<h3>Recommended actions</h3>'
    for r in d['rules']:
        if r['failed']:
            content += p(f"{r['failed']} {ISSUE_LABELS.get(r['key'],r['name'])}: {ISSUE_ACTIONS[r['key']]}")
    if not any(r['failed'] for r in d['rules']):
        content += p('No control failures recorded. Confirm evaluation eligibility before drawing conclusions.')
    content += '<h2>Audit review activity and cases</h2><h3>Follow-up status</h3>'
    content += p('Status as of ' + readable_date(d['as_of'], include_time=True))
    content += p('Demonstration activity is not a completed financial investigation. EXPO demonstration overlays are excluded. Reviewed alert status does not establish an investigation outcome.')
    content += p(f"Showing {min(WORKFLOW_LIMIT,len(alerts))} of {len(alerts)} alerts; all available in Excel. Reviewer, outcome and completion date are shown only where recorded.")
    selected_ids = {t['id'] for t in findings[:FINDING_LIMIT]}
    ordered = sorted(alerts,key=lambda a:(a['transaction_id'] not in selected_ids,str(a['transaction_id']),str(a['id'])))
    content += table(['Alert / transaction','Assigned auditor / status','Reviewer / outcome','Completed (Riyadh)'], [[short(a['id']+' / '+a['transaction_id'],65), short((a.get('assigned_auditor') or 'Not recorded')+' / '+label(a['status']),75), short((a.get('reviewer_name') or 'Not recorded')+' / '+(a.get('review_outcome') or 'Not recorded'),90),date_label(a.get('reviewed_at'))] for a in ordered[:WORKFLOW_LIMIT]]) if alerts else p('No alert reviews in this reporting period.')
    content += '<h3>Cases and investigations</h3>' + p(f"Showing {min(WORKFLOW_LIMIT,len(cases))} of {len(cases)} cases; all available in Excel. Overdue cases: {sum(overdue(c,d['as_of']) for c in cases)}.")
    content += table(['Case / auditor','Status / priority','Outcome / overdue'], [[case_reference(c)+' / '+short(c.get('assigned_auditor'),45),label(c['status'])+' / '+label(c['priority']),short(label(c.get('resolution_outcome')),70)+' / '+('Overdue' if overdue(c,d['as_of']) else 'No overdue flag')] for c in cases[:WORKFLOW_LIMIT]]) if cases else p('No related cases recorded.')
    content += '<h3>About this report</h3>'
    content += p('Draft - please review before sharing. ' + {'DEMONSTRATION':'Demonstration only: figures and reviews use test data.','OPERATIONAL':'Requester-declared operational data; origin not independently verified.','UNVERIFIED':'Data provenance is unverified.'}.get(d['data_context'],'Data provenance is unverified.'))
    content += p('Detailed records and checks are available in the Excel download. Currency totals remain separate. Missing owners or outcomes are not inferred; older saved reports may lack them.')
    return content
