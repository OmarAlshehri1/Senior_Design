from tests.workbook_helpers import schedule
from copy import deepcopy
from io import BytesIO
from openpyxl import load_workbook
from pypdf import PdfReader
import pytest
from app.services.business_reports import build_business_workbook, render_business_html
from app.services.business_report_pdf import build_business_pdf
from scripts.verify_expo_reports import fixture


@pytest.mark.parametrize('kind',['empty','no-alerts','few-alerts','many-alerts','multiple-employees','multiple-currencies'])
def test_comprehensive_pdf_complete_excel_and_immutable_snapshot(kind):
    report=fixture(kind);before=deepcopy(report)
    pdf=PdfReader(BytesIO(build_business_pdf(report)))
    assert len(pdf.pages) >= 1
    text=''.join(page.extract_text() for page in pdf.pages)
    assert 'Demonstration' in text or 'demonstration' in text
    book=load_workbook(BytesIO(build_business_workbook(report)))
    assert len(schedule(book,'Transactions',['Full transaction ID']))==len(report['document']['evidence']['transactions'])
    assert len(schedule(book,'Alerts & Reviews',['Full alert ID']))==len(report['document']['evidence']['alerts'])
    assert all(c.data_type!='f' for sheet in book for row in sheet for c in row)
    assert not any(token in str(c.value) for sheet in book for row in sheet for c in row for token in ('risk_snapshot_id','evaluation_version','{"'))
    assert all('CONTINUOUS AUDITING' in p.extract_text() for p in pdf.pages)
    if kind=='many-alerts':
        assert 'All 1000 authorized Medium and High risk transactions are included' in text
        assert len(pdf.pages)>5
        assert all(''.join(t['vendor_name'].split()) in ''.join(text.split()) for t in report['document']['evidence']['transactions'])
        assert sum(r['Risk'] in ('High','Medium') for r in schedule(book,'Transactions',['Full transaction ID']))==1000
        assert sum(r['Significant finding'] for r in schedule(book,'Transactions',['Full transaction ID']))==1000
        assert len(book['Dashboard']._charts)==5
    if kind in ('empty','no-alerts'):
        assert len(book['Alerts & Reviews'].tables)==0
    assert report==before


@pytest.mark.parametrize('payload',['=SUM(1,2)','+CMD','-1+1','@SUM(1,2)','\t=1+1','   =1+1'])
def test_untrusted_labels_remain_literal_in_all_workbook_sheets(payload):
    report=fixture('few-alerts')
    report['document']['organization_name']=payload
    report['document']['evidence']['transactions'][0]['vendor_name']=payload
    report['document']['evidence']['alerts'][0]['assigned_auditor']=payload
    book=load_workbook(BytesIO(build_business_workbook(report)))
    cells=[c for sheet in book for row in sheet for c in row if c.value==payload]
    assert cells and all(c.data_type=='s' for c in cells)
    assert '<script>' not in render_business_html(report)
