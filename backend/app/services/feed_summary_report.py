"""Export one database-generated, currently authorized aggregate snapshot."""
from app.services.feed_exception_report import build_rows_export
from app.services.executive_report import date_label


def summary_rows(report):
    rows = [
        ['Feed audit summary', 'Live saved-outcome summary; not an approved management memorandum'],
        ['Assessment basis', 'Each transaction uses its latest completed assessment; earlier results remain in assessment history.'],
        ['As of (Riyadh)', date_label(report['as_of'])], ['Source', report['source_id']], ['Scope', report['scope']],
        ['Team filter', report.get('team_id')], ['Period start (inclusive, Riyadh)', date_label(report.get('period_start'))],
        ['Period end (exclusive, Riyadh)', date_label(report.get('period_end'))], ['Period basis', report['period_basis']],
        ['Population', 'SOURCE includes canonical transactions; team and Supervisor scopes include only visible rule-failed transactions. Pending validation receipts are excluded.'],
        ['Interpretation', 'Recorded payment amounts are not losses. Rule failures and review decisions are not confirmed fraud. Simulation clocks/references remain simulation inputs.'],
        ['Currency policy', 'Separate totals by currency. No conversion or cross-currency grand total.'],
    ]
    rows.extend([[f'Count: {key}', value] for key, value in report['counts'].items()])
    for currency in report['currencies']:
        label = currency['currency'] or 'UNSPECIFIED'
        for key, value in currency.items():
            if key != 'currency':
                rows.append([f'{label}: {key}', value])
    for rule in report['rules']:
        for key, value in rule.items():
            if key != 'rule_key':
                rows.append([f"{rule['rule_key']}: {key}", value])
    if 'departments' in report:
        rows.append(['Department breakdown', f"{len(report['departments'])} of {report['departments_group_count']} department/currency groups; largest {report['departments_limit']} maximum"])
        for department in report['departments']:
            prefix = f"Department {department['category']} / {department['currency'] or 'Unspecified'}"
            for key, title in [('transactions', 'Transactions'), ('completed', 'Processed'),
                               ('failed_transactions', 'Flagged by rules'), ('recorded_amount', 'Recorded amount'),
                               ('failed_recorded_amount', 'Rule-flagged recorded amount')]:
                rows.append([f'{prefix}: {title}', department.get(key)])
    for clock in report['clocks']:
        rows.append([f"Clock: {clock['time_basis']}", clock['transactions']])
    rows.append(['Schedule coverage', f"{len(report['schedule'])} of {report['counts']['transactions']} transactions; latest {report['schedule_limit']} maximum"])
    labels = {'record_id':'Record reference','vendor_name':'Vendor','amount':'Amount (exact)',
        'currency':'Currency','received_at':'Arrival (Riyadh)','job_status':'Processing',
        'risk_level':'Risk level','risk_score':'Risk score','failed_controls':'Failed controls',
        'review_status':'Review status','resolution':'Recorded outcome','assigned_team':'Assigned team'}
    rows.append(['Significant findings shown', f"{min(8,len(report['schedule']))} of {len(report['schedule'])} eligible details. Complete eligible findings are available in Excel."])
    for transaction in report['schedule'][:8]:
        rows.append(['Transaction reference', transaction.get('record_id') or transaction['id']])
        for key, title in labels.items():
            if key in transaction:
                value=transaction[key]
                rows.append([title, date_label(value) if key=='received_at' else value])
    return [[str(key), 'Not recorded' if value is None else str(value)] for key, value in rows]


def build_summary_export(report, format):
    if format == 'pdf':
        from app.services.feed_summary_pdf import build_summary_pdf
        return build_summary_pdf(report), 'application/pdf'
    if format == 'xlsx':
        from app.services.feed_summary_workbook import build_feed_workbook
        return build_feed_workbook(report), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    if format == 'html':
        from app.services.feed_report_document import feed_report_document
        from app.services.business_reports import render_business_html
        return render_business_html(feed_report_document(report)), 'text/html'
    return build_rows_export(summary_rows(report), format, 'Feed audit summary', 'Feed summary')
