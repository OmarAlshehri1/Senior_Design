from tests.workbook_helpers import schedule
from copy import deepcopy
from io import BytesIO

from openpyxl import load_workbook
from pypdf import PdfReader
import pytest

from app.services.business_reports import build_business_workbook, render_business_html
from app.services.business_report_pdf import build_business_pdf
from app.services.executive_report import employee_performance, review_rows, transaction_reference
from app.services.feed_report_document import feed_report_document
from scripts.verify_expo_reports import fixture, feed_fixture


def test_complete_medium_high_detail_keeps_actual_reviewer_distinct_from_assignee_and_late_activity():
    report=fixture('few-alerts');d=report['document']
    alert=d['evidence']['alerts'][0]
    alert.update(assigned_auditor='Assigned Alice',assigned_auditor_id='alice',assigned_auditor_role='AUDITOR',
        reviewer_name='Reviewer Bob',reviewer_id='bob',reviewer_role='SUPERVISOR',team_name='Authorized team',
        supervisor_name='Reviewer Bob',review_outcome='No issue found after invoice inspection')
    d['evidence']['transactions'][1].update(risk_level='MEDIUM',risk_score=62,vendor_name='Medium without alert')
    d['evidence']['transactions'][0]['id']='PAY-0123456789abcdef0123456789abcdef'
    alert['transaction_id']=d['evidence']['transactions'][0]['id']
    d['evidence']['cases'][0]['transaction_id']=alert['transaction_id']
    before=deepcopy(report)
    people={r['id']:r for r in employee_performance(d) if r['id']}
    assert people['alice']['assigned']==1 and people['alice']['completed']==1
    assert people['alice']['performed']==0
    assert people['bob']['assigned']==0 and people['bob']['performed']==1
    text=''.join(page.extract_text() for page in PdfReader(BytesIO(build_business_pdf(report))).pages)
    compact=''.join(text.split())
    for value in ('Assigned Alice','Reviewer Bob','Medium without alert','No issue found after invoice inspection',
                  'TR-01234567','19 Oct 2026, 13:30 Riyadh','may have occurred later'):
        assert ''.join(value.split()) in compact
    assert '0123456789abcdef0123456789abcdef' not in text
    book=load_workbook(BytesIO(build_business_workbook(report)))
    rows=schedule(book,'Alerts & Reviews',['Full alert ID'])
    row=next(r for r in rows if r['Full transaction ID']==alert['transaction_id'])
    assert (row['Assigned auditor'],row['Actual reviewer'],row['Review status'],row['Review outcome'])==('Assigned Alice','Reviewer Bob','Reviewed',alert['review_outcome'])
    assert sum(r['Risk'] in ('High','Medium') for r in schedule(book,'Transactions',['Full transaction ID']))==5
    assert 'Assigned Alice' in render_business_html(report)
    assert report==before


def test_reopened_reviews_do_not_credit_stale_completion_and_assignment_is_not_in_review():
    report=fixture('few-alerts');d=report['document'];a=d['evidence']['alerts'][0]
    a.update(status='ACTIVE',reviewer_name='Stale reviewer',reviewer_id='stale',reviewed_at=d['as_of'],review_outcome='Old outcome')
    row=review_rows(d)[0]
    assert all(row[k] is None for k in ('reviewer_name','reviewer_id','reviewed_at','review_outcome'))
    assert not any(r['id']=='stale' for r in employee_performance(d))
    html=render_business_html(report)
    assert 'Stale reviewer' not in html and 'Old outcome' not in html
    assert 'Awaiting review' in html


def test_duplicate_recorded_names_never_merge_identified_employees_or_leak_additional_people():
    d=fixture('few-alerts')['document']
    for i,a in enumerate(d['evidence']['alerts']):
        a.update(assigned_auditor='Same name',assigned_auditor_id=f'person-{i}',reviewer_name=None)
    rows=employee_performance(d)
    assert len([r for r in rows if r['name']=='Same name'])==4
    assert all(r['assigned']==1 for r in rows if r['name']=='Same name')
    assert transaction_reference('EXPO-20261203-abcdef0123456789abcd')=='TR-ABCDEF01'


def test_source_adapter_uses_full_population_aggregates_and_rejects_incomplete_export():
    r=feed_fixture(3)
    r.update(evaluated_transactions=92,risk_distribution={'LOW':88,'MEDIUM':1,'HIGH':1})
    r['counts']['transactions']=100
    r['schedule'][0].update(risk_level='MEDIUM',risk_score=61)
    d=feed_report_document(r)['document']
    assert d['metrics']['total_transactions']==100
    assert d['metrics']['evaluated_transactions']==92
    assert d['metrics']['coverage_percent']=='92.00'
    assert d['metrics']['risk_distribution']==r['risk_distribution']
    assert len(d['evidence']['transactions'])==3
    r['eligible_findings']=4
    with pytest.raises(ValueError,match='incomplete'):feed_report_document(r)
