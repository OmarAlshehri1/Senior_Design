from copy import deepcopy
from io import BytesIO

from openpyxl import load_workbook
import pytest

from app.services.business_reports import build_business_workbook
from app.services.executive_report import short_reference, employee_performance, review_rows
from app.services.executive_workbook import SHEETS, excel_date
from app.services.feed_summary_report import build_summary_export
from scripts.verify_comprehensive_reports import sample
from scripts.verify_expo_reports import feed_fixture
from tests.workbook_helpers import schedule


@pytest.mark.parametrize('count',[0,20,1200])
def test_six_sheets_retain_every_transaction_alert_case_and_control_observation(count):
    report=sample(count);before=deepcopy(report);d=report['document']
    book=load_workbook(BytesIO(build_business_workbook(report)))
    assert book.sheetnames==SHEETS
    tx=schedule(book,'Transactions',['Full transaction ID'])
    assert len(tx)==count
    assert {r['Full transaction ID'] for r in tx}=={t['id'] for t in d['evidence']['transactions']}
    for actual,expected in zip(tx,d['evidence']['transactions']):
        assert actual['Transaction']==short_reference(expected['id'])
        assert actual['Amount']==expected['amount']
        assert actual['Recorded amount (exact)']==str(expected['amount'])
        assert actual['Date (Riyadh)']==excel_date(expected['timestamp'])
    reviews=schedule(book,'Alerts & Reviews',['Full alert ID'])
    assert len(reviews)==len(d['evidence']['alerts'])
    for actual,expected in zip(reviews,review_rows(d)):
        assert actual['Assigned auditor']==(expected.get('assigned_auditor') or 'Unassigned')
        assert actual['Actual reviewer']==expected.get('reviewer_name')
        assert actual['Review outcome']==expected.get('review_outcome')
        assert actual['Completion (Riyadh)']==excel_date(expected.get('reviewed_at'))
        assert actual['Activity context']=='Demonstration'
    cases=schedule(book,'Cases',['Full case ID'])
    assert len(cases)==len(d['evidence']['cases'])
    evidence=schedule(book,'Risk Analysis',['Recorded observation'])
    expected=[(t['id'],r.get('detail')) for t in d['evidence']['transactions'] for r in t['rule_results'] if r['status']!='PASSED']
    assert [(r['Full transaction ID'],r['Recorded observation']) for r in evidence]==expected
    employees=schedule(book,'Team Performance',['Actually performed'])
    assert sum(r['Actually performed'] for r in employees)==sum(r['performed'] for r in employee_performance(d))
    assert all(not ws.sheet_view.showGridLines and ws.freeze_panes for ws in book)
    assert all(ws.sheet_view.zoomScale==100 for ws in book)
    assert all(not ws.auto_filter.ref for ws in book if ws.tables)
    assert all(c.data_type!='f' for ws in book for row in ws for c in row)
    assert report==before


def test_native_charts_have_fixed_grid_fonts_no_ring_labels_and_scoped_counts():
    report=sample(20);book=load_workbook(BytesIO(build_business_workbook(report)))
    charts=book['Dashboard']._charts
    assert len(charts)==5
    assert [(c.anchor._from.col,c.anchor._from.row) for c in charts]==[(1,19),(11,19),(1,31),(11,31),(1,43)]
    assert len({(c.anchor.ext.cx,c.anchor.ext.cy) for c in charts})==1
    assert charts[0].dataLabels is None  # Counts/shares in a separate native legend.
    for ws in book:
        for c in ws._charts:
            assert c.title is not None and c.title.tx.rich is not None
            assert c.visible_cells_only is False
            if c.__class__.__name__=='BarChart':
                assert c.dataLabels.showVal is True and c.dataLabels.showCatName is False
                assert c.x_axis.tickLblPos=='low'
    assert len(book['Team Performance']._charts)==2
    currencies=schedule(book,'Risk Analysis',['Amounts recorded'])
    assert {r['Currency'] for r in currencies}=={'SAR','USD','EUR'}
    assert len(book._external_links)==0


def test_source_exact_decimals_department_rows_and_processing_counts_survive_six_sheet_layout():
    source=feed_fixture(3);source['schedule'][0]['amount']='123456789012345678.01'
    source['currencies'][0]['recorded_amount']='123456789012345678.01'
    source['departments']=[{'category':'=NOT_A_FORMULA','currency':'SAR','transactions':3,'completed':3,'failed_transactions':3,'recorded_amount':'123456789012345678.01','failed_recorded_amount':'125.50'}]
    source['departments_group_count']=1
    before=deepcopy(source)
    book=load_workbook(BytesIO(build_summary_export(source,'xlsx')[0]))
    assert book.sheetnames==SHEETS
    assert schedule(book,'Transactions',['Source record'])[0]['Recorded amount (exact)']=='123456789012345678.01'
    assert schedule(book,'Risk Analysis',['Amounts recorded'])[0]['Recorded value']=='123456789012345678.01'
    department=schedule(book,'Risk Analysis',['Department / category'])[0]
    assert department['Department / category']=='=NOT_A_FORMULA'
    assert department['Recorded value']=='123456789012345678.01'
    assert len(schedule(book,'Risk Analysis',['Recorded count']))==len(source['counts'])
    assert len(schedule(book,'Risk Analysis',['Passed','Unavailable']))==len(source['rules'])
    assert all(c.data_type!='f' for ws in book for row in ws for c in row)
    assert source==before


def test_all_saved_narrative_prose_remains_literal_and_readable_in_risk_analysis():
    report=sample(20)
    text='=literal advisory text: '+('Retain the full saved review recommendation. '*35)
    report['document']['findings'][0]['analysis']={'interpretation':text}
    book=load_workbook(BytesIO(build_business_workbook(report)))
    cells=[c for row in book['Risk Analysis'] for c in row if c.value==text]
    assert len(cells)==1 and cells[0].data_type=='s'
    assert book['Risk Analysis'].row_dimensions[cells[0].row].height>100
