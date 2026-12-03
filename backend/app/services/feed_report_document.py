"""Adapt authoritative source aggregates and complete eligible detail to one layout."""
from decimal import Decimal, ROUND_HALF_UP
from app.services.business_reports import build_document, RULES


def feed_report_document(report):
    if report.get('schedule_truncated') or report.get('eligible_findings',0)>len(report['schedule']):
        raise ValueError('Detailed report is incomplete; narrow the reporting period.')
    rows=report['schedule']
    transactions=[];alerts=[]
    for t in rows:
        transactions.append({'id':t['id'],'display_reference':t.get('record_id'),'timestamp':t.get('transaction_timestamp'),
            'vendor_name':t.get('vendor_name'),'amount':t.get('amount'),'currency':t.get('currency'),
            'risk_level':t.get('risk_level'),'risk_score':t.get('risk_score'),
            'rule_results':t.get('rule_results') or []})
        if t.get('failed'):
            completion=t.get('completion') or {}
            alerts.append({'id':t['id'],'transaction_id':t['id'],
                'severity':t.get('risk_level') or 'Not rated','status':t.get('review_status') or 'OPEN',
                'assigned_auditor':None,'team_name':t.get('assigned_team'),
                'reviewer_id':completion.get('reviewer_id'),'reviewer_name':completion.get('reviewer_name'),
                'reviewer_role':completion.get('reviewer_role'),'reviewed_at':completion.get('reviewed_at'),
                'review_outcome':t.get('resolution')})
    source={'organization_name':'Uploaded-source audit','prepared_by':{},'scope':report['scope'],
        'team_id':report.get('team_id'),'team_name':None,'period_start':report.get('period_start'),
        'period_end':report.get('period_end'),'as_of':report['as_of'],'transactions':transactions,'alerts':alerts,'cases':[],
        'dataset':{'label':report['source_id']}}
    d=build_document(source,recipient='Management and authorized Audit Supervisor',sender='Continuous Auditing System',data_context='UNVERIFIED')
    total=report['counts']['transactions'];m=d['metrics']
    m['total_transactions']=total
    evaluated=report.get('evaluated_transactions')
    m['evaluated_transactions']=evaluated if evaluated is not None else 0
    m['coverage_percent']=str((Decimal(evaluated)*100/total).quantize(Decimal('.01'),rounding=ROUND_HALF_UP)) if evaluated is not None and total else None
    distribution=report.get('risk_distribution')
    # Legacy saved source summaries have no complete risk aggregate. Never
    # pretend a 100-row preview or a failed-only schedule represents all rows.
    m['risk_distribution']=distribution or {'LOW':0,'MEDIUM':0,'HIGH':0}
    m['unscored_transactions']=total-report['counts'].get('combined_risk_scored',0)
    m['amount_totals']=[{'currency':r.get('currency') or 'Unspecified','amount':r['recorded_amount'],'transactions':r.get('amounts_recorded')} for r in report['currencies'] if r.get('recorded_amount') is not None]
    m['average_risk_score']=report.get('average_risk_score')
    d['risk_trend']=report.get('risk_trend',[])
    d['rules']=[{'key':r['rule_key'],'name':RULES.get(r['rule_key'],(r['rule_key'],))[0],
        'evaluated':r.get('passed',0)+r.get('failed',0),'failed':r.get('failed',0),
        'not_evaluated':total-r.get('passed',0)-r.get('failed',0)} for r in report['rules']]
    d['recommendations']=[{'priority':'HIGH','action':RULES[r['key']][1],'finding_id':r['key']} for r in d['rules'] if r['failed'] and r['key'] in RULES]
    d['source_limitations']='Uploaded-source periods select receipt arrival, not original transaction date. Details cover all authorized rule-failed or Medium/High transactions; normal transactions remain aggregated. Work is assigned to teams; individual assignees and linked cases are not recorded by this source workflow. Actual completion identities are drawn from the current CLOSE event only. Imported amounts remain exact decimal text in Excel.'
    d['source_departments']=report.get('departments',[])
    d['source_departments_group_count']=report.get('departments_group_count',0)
    d['source_aggregate_available']=evaluated is not None
    d['period_basis']='Receipt arrival; original transaction dates are shown separately.'
    d['case_data_available']=False
    # Findings built from an eligible subset must not make population claims.
    d['findings']=[]
    d['conclusion']='Review stored exceptions and recorded review decisions within the authorized uploaded-source scope.'
    return {'id':'uploaded-snapshot','created_at':report['as_of'],'document':d}
