"""Memoranda from saved evidence, with separately labelled optional AI commentary."""
from __future__ import annotations

from collections import Counter, defaultdict
from copy import deepcopy
from decimal import Decimal, ROUND_HALF_UP
from datetime import datetime
from app.services.report_periods import RIYADH
from typing import Any

from app.repositories import identity
from app.services.report_periods import normalize_report_period
from app.services.report_narratives import enrich_findings

RULES = {
    'segregation_of_duties': ('Segregation of Duties', 'Verify creator/approver separation and supporting approval evidence.'),
    'approval_limits': ('Approval Limits', 'Check the recorded authorization limit and supporting approval.'),
    'duplicate_payment': ('Duplicate Payments', 'Compare invoices and payment history before deciding whether a duplicate occurred.'),
    'invoice_splitting': ('Invoice Splitting', 'Review related invoices within the rule window and their approval evidence.'),
    'ghost_vendors': ('Ghost Vendors', 'Reconcile the vendor against the approved registry and validate registration status.'),
}

GLOSSARY = ('A failed-rule occurrence is one failed rule for one transaction; several may refer to the same transaction. '
            'Coverage counts transactions with at least one executed rule. A reviewed alert is not necessarily remediated. '
            'Transaction value is not loss. The extraction date differs from the transaction period. Unscored is not low risk.')


def _money_totals(rows: list[dict]) -> list[dict]:
    totals: dict[str, Decimal] = defaultdict(Decimal)
    counts: Counter = Counter()
    for row in rows:
        if row.get('amount') is not None and row.get('currency'):
            currency = row['currency']
            totals[currency] += Decimal(str(row['amount']))
            counts[currency] += 1
    return [{'currency': key, 'amount': str(value), 'transactions': counts[key]}
            for key, value in sorted(totals.items())]


def _risk_trend(transactions):
    groups = {}
    for row in transactions:
        if not row.get('timestamp') or row.get('risk_score') is None:
            continue
        day = datetime.fromisoformat(row['timestamp'].replace('Z', '+00:00')).astimezone(RIYADH).date().isoformat()
        group = groups.setdefault(day, {'sum': Decimal(0), 'count': 0})
        group['sum'] += Decimal(str(row['risk_score']))
        group['count'] += 1
    return [{'date': day, 'transactions': group['count'],
             'average_risk_score': str((group['sum']/group['count']).quantize(Decimal('.01'), rounding=ROUND_HALF_UP))}
            for day, group in sorted(groups.items())]


def build_document(source: dict, *, recipient: str, sender: str, data_context: str) -> dict:
    transactions = source['transactions']
    alerts, cases = source['alerts'], source['cases']
    total = len(transactions)
    evaluated = sum(any(r.get('status') in ('PASSED', 'FAILED') for r in t['rule_results']) for t in transactions)
    risks = Counter(t.get('risk_level') for t in transactions)
    scores = [Decimal(str(t['risk_score'])) for t in transactions if t.get('risk_score') is not None]
    high = [t for t in transactions if t.get('risk_level') == 'HIGH']
    affected = {t['id'] for t in transactions if any(r.get('status') == 'FAILED' for r in t['rule_results'])}
    rules = []
    recommendations = []
    findings = [{
        'id': 'F1', 'title': 'Risk priorities',
        'text': f"{len(high)} of {total} transactions are classified HIGH; {risks['MEDIUM']} are MEDIUM and {risks['LOW']} LOW. "
                f"{total-len(scores)} have no stored combined risk score. Recorded transaction values are not confirmed losses or validated financial exposure.",
        'transaction_ids': [t['id'] for t in high],
    }]
    if high:
        recommendations.append({'finding_id': 'F1', 'priority': 'HIGH', 'proposed_owner': 'Audit Supervisor / assigned Auditor',
                                'action': 'Review high-risk records and supporting documents; document each investigation outcome.'})
    for key, (name, recommendation) in RULES.items():
        executed, failed, reasons = set(), set(), Counter()
        for transaction in transactions:
            results = [r for r in transaction['rule_results'] if r.get('rule_key') == key]
            if any(r.get('status') in ('PASSED', 'FAILED') for r in results):
                executed.add(transaction['id'])
            else:
                evidence = (results[0].get('evidence') or {}) if results else {}
                reason = ('SNAPSHOT_OR_RULE_MISSING' if not results else
                          'MISSING_REQUIRED_FIELDS' if evidence.get('missing_fields') or evidence.get('missing_any_of') else
                          'CONTEXT_UNAVAILABLE' if evidence.get('historical_context_available') is False or evidence.get('vendor_registry_available') is False else
                          'NOT_EVALUATED')
                reasons[reason] += 1
            if any(r.get('status') == 'FAILED' for r in results):
                failed.add(transaction['id'])
        rules.append({'key': key, 'name': name, 'evaluated': len(executed), 'not_evaluated': total-len(executed),
                      'failed': len(failed), 'transaction_ids': sorted(failed), 'exclusions': dict(reasons)})
        if failed:
            reference = f'F{len(findings)+1}'
            findings.append({'id': reference, 'title': name,
                             'text': f"{len(failed)} transactions have a stored FAILED result for {name}, out of {len(executed)} evaluated for this rule. "
                                     'These are indicators for review, not confirmed fraud or proof of loss. Root cause is not established.',
                             'transaction_ids': sorted(failed)})
            recommendations.append({'finding_id': reference, 'priority': 'HIGH' if any(t['id'] in failed for t in high) else 'MEDIUM',
                                    'proposed_owner': 'Audit Supervisor / relevant control owner', 'action': recommendation})
    followup_ref = f'F{len(findings)+1}'
    active_alerts = sum(a['status'] == 'ACTIVE' for a in alerts)
    findings.append({'id': followup_ref, 'title': 'Follow-up at the evidence extraction date',
                     'text': f"{len(alerts)} authorized related alerts: {active_alerts} ACTIVE and {sum(a['status']=='REVIEWED' for a in alerts)} REVIEWED. "
                             f"{len(cases)} authorized related cases, including {sum(c['status']=='CLOSED' for c in cases)} CLOSED. "
                             'These are current states at the extraction date, not reconstructed period-end states. Reviewed does not mean remediated.',
                     'transaction_ids': []})
    if active_alerts:
        recommendations.append({'finding_id': followup_ref, 'priority': 'HIGH', 'proposed_owner': 'Audit Supervisor',
                                'action': 'Assign and investigate outstanding alerts; record decisions and linked cases where appropriate.'})
    coverage_ref = f'F{len(findings)+1}'
    findings.append({'id': coverage_ref, 'title': 'Evaluation coverage and data limitations',
                     'text': f'{evaluated} of {total} transactions have at least one executed rule. '
                             f"{sum(t.get('data_quality_status')=='PARTIAL' for t in transactions)} are marked PARTIAL for data quality. "
                             'This does not imply all five rules executed. Per-rule eligibility and exclusion reasons are in Appendix B.',
                     'transaction_ids': [t['id'] for t in transactions if not any(r.get('status') in ('PASSED','FAILED') for r in t['rule_results'])]})
    if evaluated < total or any(r['not_evaluated'] for r in rules):
        recommendations.append({'finding_id': coverage_ref, 'priority': 'MEDIUM', 'proposed_owner': 'Audit Supervisor / data owner',
                                'action': 'Review eligibility and missing context before making broader control-coverage claims.'})
    scope_description = ('All dated organization transactions in the selected reporting period.' if source['scope'] == 'ORGANIZATION' else
                         'Only dated transactions linked to currently assigned team alerts or team cases. Unlinked transactions and other teams are excluded.')
    coverage = str((Decimal(evaluated)*100/total).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)) if total else None
    context = {'DEMONSTRATION': 'User-declared demonstration data; findings are for workflow validation, not real business conclusions.',
               'OPERATIONAL': 'User-declared operational data; this classification is not independent source validation.',
               'UNVERIFIED': 'Data provenance is unverified; synthetic and operational records have not been independently distinguished.'}[data_context]
    document = {
        'schema_version': '2.0.0', 'approval_status': 'DRAFT', 'generation_status': 'COMPLETED',
        'title': 'Business Audit Report', 'reporting_timezone': 'Asia/Riyadh',
        'organization_name': source['organization_name'], 'recipient': recipient, 'sender': sender,
        'prepared_by': deepcopy(source['prepared_by']), 'data_context': data_context,
        'scope': source['scope'], 'team_id': source.get('team_id'), 'team_name': source.get('team_name'),
        'period_start': source['period_start'], 'period_end': source['period_end'], 'as_of': source['as_of'],
        'review': {'reviewer': None, 'designation': None, 'reviewed_at': None, 'signature': None},
        'terms': f"This draft helps management prioritize investigation and control review. {scope_description} "
                 'It is not an external audit opinion, assurance of complete control effectiveness, or confirmation of fraud. '
                 'Direct ERP/POS integration is not established by this report.',
        'methodology': 'Transactions are selected by their transaction timestamp within the selected half-open period; calendar dates and times are interpreted in Asia/Riyadh. '
                       'The latest persisted evaluation and combined-risk snapshots at extraction are used without re-running rules or the model. '
                       'The five rules are Segregation of Duties, Approval Limits, Duplicate Payments, Invoice Splitting and Ghost Vendors. '
                       'Isolation Forest supplies the anomaly component. Risk = 0.60 × rule score + 0.40 × anomaly score. '
                       'LOW < 50; MEDIUM ≥ 50 and < 75; HIGH ≥ 75. Scores are review-priority indicators, not fraud probabilities. '
                       'Evaluation coverage means at least one rule executed, not all five. Per-rule denominators are shown separately. '
                       'Rule evidence and risk inputs have their own source IDs, versions and dates in the appendices; they may be from different evaluations. '
                       'Alert/case states are captured at extraction and may post-date the transaction period.',
        'limitations': [context, f"{source.get('undated_in_scope', 0)} undated transactions in the authorized cohort are excluded from date-bounded reports; this count is not a count for the selected day.",
                        'No root cause, monetary loss, policy breach adjudication, or remediation is inferred from a score or failed rule.',
                        'Currency totals include only records with both amount and currency. Missing values are not assumed to be zero.',
                        'No historical period-end workflow state is reconstructed. No external supporting documents were examined by the generator.'],
        'metrics': {'total_transactions': total, 'evaluated_transactions': evaluated, 'coverage_percent': coverage,
                    'scored_transactions': len(scores), 'average_risk_score': str((sum(scores)/len(scores)).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)) if scores else None,
                    'risk_distribution': {key: risks[key] for key in ('LOW', 'MEDIUM', 'HIGH')},
                    'unscored_transactions': total-len(scores), 'unique_exception_transactions': len(affected),
                    'rule_failure_occurrences': sum(r['failed'] for r in rules),
                    'amount_totals': _money_totals(transactions), 'high_risk_amount_totals': _money_totals(high),
                    'missing_amount_or_currency': sum(t.get('amount') is None or not t.get('currency') for t in transactions)},
        'risk_trend': _risk_trend(transactions), 'rules': rules, 'findings': findings, 'recommendations': recommendations,
        'conclusion': ('No dated transactions fall within this authorized scope and period. No assurance conclusion can be drawn.' if not total else
                       f"The {len(affected)} transactions with rule exceptions and {len(high)} high-risk classifications identify review priorities. "
                       'These groups may overlap and must not be added together. Results do not establish fraud, loss, or overall control effectiveness. '
                       'Interpret the conclusions within the stated data context and eligibility limitations.'),
        'evidence': deepcopy({'transactions': transactions, 'alerts': alerts, 'cases': cases}),
    }
    dataset = source.get('dataset')
    if isinstance(dataset, dict):
        document['dataset'] = deepcopy(dataset)
        document['limitations'].insert(0, f"Dataset: {dataset.get('label')}; source SHA-256: {dataset.get('source_sha256') or 'unavailable'}.")
        if dataset.get('source_schema') == 'PAYMENTS_SIMULATION_WORKBOOK':
            document['limitations'].insert(1, 'The Payments dataset is simulation-enriched: actors, approval limits, vendor references and time of day are simulated. Rule exceptions use these workbook references. AI scores are payment-pattern ranks, not fraud probabilities.')
    # Always provide detailed explanations, even offline or without a provider.
    return enrich_findings(document, requested=False)


def generate_business_report(*, actor_id: str, period_start=None, period_end=None,
                             recipient='Management and Audit Supervisor', sender='Continuous Auditing System — automated preparation',
                             data_context='UNVERIFIED', use_gemini=True) -> dict:
    if period_start is not None:
        period_start, period_end = normalize_report_period(period_start, period_end)
        source = identity.rpc('get_business_report_range_source', p_actor=actor_id,
                              p_start=period_start.isoformat(), p_end=period_end.isoformat())
    else:
        source = identity.rpc('get_business_report_source', p_actor=actor_id, p_start=None)
    if not isinstance(source, dict) or not all(k in source for k in ('transactions','alerts','cases','organization_name','as_of')):
        raise identity.IdentityError('REPORT_SOURCE_UNAVAILABLE')
    document = build_document(source, recipient=recipient, sender=sender, data_context=data_context)
    document = enrich_findings(document, requested=use_gemini)
    saved = identity.rpc('save_business_report', p_actor=actor_id, p_document=document)
    if not isinstance(saved, dict) or not saved.get('id'):
        raise identity.IdentityError('REPORT_SAVE_UNAVAILABLE')
    return saved


def read_business_reports(*, actor_id: str, report_id=None, page=1, page_size=25):
    return identity.rpc('read_business_reports', p_actor=actor_id, p_id=str(report_id) if report_id else None,
                        p_page=page, p_page_size=page_size)


def render_business_html(report: dict) -> str:
    """Management-facing preview; technical schedules remain in Excel."""
    from app.services.daily_business_presentation import render_daily_overview
    return (
        '<!doctype html><html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width, initial-scale=1">'
        '<meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; style-src &apos;unsafe-inline&apos;; base-uri &apos;none&apos;; form-action &apos;none&apos;">'
        '<title>Business Audit Report</title><style>'
        'body{font:15px/1.6 Arial,sans-serif;color:#172536;max-width:1000px;margin:24px auto;padding:24px;background:white}'
        'h1{font-size:32px}h2{color:#087f79;border-bottom:2px solid #087f79;padding-bottom:6px}h3{font-size:16px}'
        'table{border-collapse:collapse;width:100%;margin:16px 0;font-size:13px;overflow-wrap:anywhere}'
        'th,td{padding:9px;border:1px solid #cbd5e1;text-align:left;vertical-align:top}th{background:#edf3f8}'
        '.bars span{display:block;height:12px;background:#087f79}.bars>div{margin:8px 0}'
        '.kpi-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.kpi-card{padding:16px;background:#f0f6f7;border-radius:8px}.kpi-card span{display:block;font-size:12px;color:#536779}.kpi-card strong{display:block;font-size:28px;color:#087f79}'
        '.chart-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.chart-card{padding:16px;background:#f4f8f9;border-radius:8px}.transaction-card{border-top:1px solid #dce5e9;padding-top:10px}.table-scroll{overflow-x:auto}'
        '@media(max-width:600px){body{padding:12px}.chart-grid{grid-template-columns:1fr}.kpi-grid{gap:6px}.kpi-card{padding:10px}.kpi-card strong{font-size:22px}}'
        '@media print{@page{size:A4;margin:14mm}body{margin:0;padding:0;font-size:10pt}thead{display:table-header-group}tr{break-inside:avoid}h2,h3{break-after:avoid}table{font-size:8pt}}'
        '</style></head><body>' + render_daily_overview(report) + '</body></html>'
    )


def build_business_workbook(report: dict) -> bytes:
    from app.services.executive_workbook import build_executive_workbook
    return build_executive_workbook(report)
