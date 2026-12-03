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
    from app.services.executive_report import (detailed_transactions, distributions, review_rows,
        review_status, employee_performance, date_label, label, short_reference, case_reference, overdue)
    d=report['document'];m=d['metrics'];alerts=review_rows(d);groups=distributions(d)
    e=lambda value:escape(str(value if value is not None else 'Not recorded'),quote=True)
    def p(text):return '<p>'+e(text)+'</p>'
    def table(headers,rows):
        return '<div class="table-scroll"><table><thead><tr>'+''.join('<th>'+e(h)+'</th>' for h in headers)+'</tr></thead><tbody>'+''.join('<tr>'+''.join('<td>'+e(v).replace('\n','<br>')+'</td>' for v in row)+'</tr>' for row in rows)+'</tbody></table></div>'
    def chart(kind,values):
        values={k:v for k,v in values.items() if v}
        if not values:return ''
        maximum=max(values.values());total=sum(values.values())
        return '<section class="chart-card"><h3>'+e(label(kind))+'</h3><div class="bars" data-chart="'+kind+'">'+''.join('<div>'+e(k)+': '+e(f'{v:,} ({v/total:.1%})')+'<span style="width:'+str(v*100/maximum)+'%"></span></div>' for k,v in values.items())+'</div></section>'
    done=sum(review_status(a)=='Reviewed' for a in alerts)
    content='<h1>Business Audit Report</h1>'+p(d['organization_name'])+p('Reporting period: '+date_label(d['period_start'])+' to '+date_label(d['period_end'])+' (end exclusive)')
    content+=p(f"Source: {(d.get('dataset') or {}).get('label') or 'Connected data'} | Scope: {d.get('team_name') or label(d['scope'])} | {label(d['data_context'])}")
    content+=p('Prepared for: '+d['recipient'])
    content+=p('Recorded transaction values are not confirmed losses. Risk scores prioritize review; unscored records are not low risk.')
    content+='<h2>Executive Overview</h2><div class="kpi-grid">'
    for name,value in [('Transactions',m['total_transactions']),('Total evaluated',m['evaluated_transactions']),('Evaluation coverage',str(m['coverage_percent'])+'%' if m['coverage_percent'] is not None else 'N/A'),('High risk',m['risk_distribution']['HIGH']),('Medium risk',m['risk_distribution']['MEDIUM']),('Low risk',m['risk_distribution']['LOW']),('Active alerts',len(alerts)-done),('Completed reviews',done),('Pending reviews',len(alerts)-done)]:
        content+='<div class="kpi-card"><span>'+e(name)+'</span><strong>'+e(f'{value:,}' if isinstance(value,int) else value)+'</strong></div>'
    content+='</div>'+p('Recorded transaction values by currency: '+amount_label(m['amount_totals']))
    if not m['total_transactions']:content+=p('No transactions were recorded in this authorized reporting period. No assurance conclusion can be drawn.')
    content+='<h2>Risk and Financial Analysis</h2><div class="chart-grid">'+chart('risk',chart_values(d,'risk'))+chart('issues',chart_values(d,'issues'))
    for kind in ('severity','reviews','cases'):content+=chart(kind,groups[kind])
    content+='</div>'
    if len(d.get('risk_trend',[]))>=2:
        content+='<h3>Risk trend by transaction date</h3>'+table(['Riyadh date','Average stored score','Scored transactions'],[[r['date'],r['average_risk_score'],r['transactions']] for r in d['risk_trend']])
    content+=p('Charts describe stored observations at extraction, not reconstructed period-end states. Checks were incomplete.' if any(r['not_evaluated'] for r in d['rules']) else 'All five controls were executed for each transaction in scope.')
    content+='<h2>Employee Performance</h2>'
    people=employee_performance(d)
    content+=p('Assigned/completed measures describe the assigned queue; reviews performed credit the actual stored reviewer separately. Names do not establish identity. Work teams describe the assignment scope.')
    content+=chart('employee workload',{r['name']+' ['+str(i+1)+']':r['assigned'] for i,r in enumerate(people)})
    content+=table(['Employee','Role','Work team / supervisor','Assigned','Completed','Remaining','Completion','Reviews performed','Cases / closed'],[[r['name'],r['role'],str(r['team'] or 'Not recorded')+' / '+str(r['supervisor'] or 'Not recorded'),r['assigned'],r['completed'],r['remaining'],f"{r['completion']:.1%}" if r['completion'] is not None else 'N/A',r['performed'],f"{r['cases']} / {r['cases_completed']}"] for r in people]) if people else p('Employee ownership is not recorded in this snapshot; no performance is inferred.')
    content+='<h2>Cases and Investigations</h2>'+table(['Case','Transaction','Auditor','Priority / status','Resolution','Closure (Riyadh)','Overdue'],[[case_reference(c),short_reference(c['transaction_id']),c.get('assigned_auditor') or 'Unassigned',label(c['priority'])+' / '+label(c['status']),label(c.get('resolution_outcome')),date_label(c.get('closed_at')),'Overdue' if overdue(c,d['as_of']) else 'No overdue flag'] for c in d['evidence']['cases']])
    details=detailed_transactions(d)
    content+='<h2>Detailed Medium and High Risk Transactions'+(' / Appendix' if len(details)>25 else '')+'</h2>'+p(f'All {len(details)} authorized Medium and High risk transactions are included. Complete identifiers are retained in Excel.')
    for t in details:
        content+='<section class="transaction-card"><h3>'+e(short_reference(t.get('display_reference') or t['id']))+' · '+e(label(t.get('risk_level')))+'</h3>'
        content+=table(['Date (Riyadh)','Vendor','Amount / currency','Risk score','Failed controls'],[[date_label(t.get('timestamp')),t.get('vendor_name'),f"{t.get('currency') or 'Unspecified'} {money(t['amount']) if t.get('amount') is not None else 'Not recorded'}",t.get('risk_score'),', '.join(r.get('rule_name') or label(r.get('rule_key')) for r in t['rule_results'] if r.get('status')=='FAILED') or 'None recorded']])
        content+=table(['Assigned auditor','Actual reviewer','Review status','Review outcome','Completed (Riyadh)'],[[a.get('assigned_auditor') or 'Unassigned',a.get('reviewer_name'),review_status(a),a.get('review_outcome'),date_label(a.get('reviewed_at'))] for a in t['alerts']]) if t['alerts'] else p('Unassigned; awaiting review — no linked alert. Reviewer, outcome and completion date are not recorded.')
        content+=p('Linked cases: '+(', '.join(case_reference(c) for c in t['cases']) or 'None recorded'))+'</section>'
    low=sum(t.get('risk_level')=='LOW' and any(r.get('status')=='FAILED' for r in t['rule_results']) for t in d['evidence']['transactions'])
    content+=p(f'Low-risk control exceptions: {low} transactions; complete eligible details are in Excel.')
    content+='<h2>Findings and Recommendations</h2>'
    for recommendation in d['recommendations']:content+=p(label(recommendation['priority'])+' priority: '+recommendation['action'])
    content+=p('Follow-up status as of '+date_label(d['as_of'])+'. Transactions are selected by their reporting period; review and case activity may have occurred later. Reviewed does not establish remediation or confirmed fraud. Missing names, outcomes and dates are not inferred.')
    content+=p('Demonstration activity is not a completed financial investigation. EXPO demonstration overlays are excluded. Draft — human review required. Detailed records and checks are available in the Excel download.')
    if d.get('source_limitations'):content+=p(d['source_limitations'])
    if (d.get('dataset') or {}).get('source_schema')=='PAYMENTS_SIMULATION_WORKBOOK':content+=p('Simulation-enriched source: actors, limits and vendor references are simulated. AI scores are pattern ranks, not fraud probabilities.')
    return content
