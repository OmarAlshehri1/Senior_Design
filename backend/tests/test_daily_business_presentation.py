from tests.workbook_helpers import schedule
from copy import deepcopy
from io import BytesIO

from openpyxl import load_workbook
from pypdf import PdfReader

from app.services.business_reports import render_business_html, build_business_workbook
from app.services.business_report_pdf import build_business_pdf
from app.services.daily_business_presentation import supplier_rows, chart_values
from tests.test_business_reports import report


def test_daily_exports_use_saved_values_with_currencies_and_missing_values_separate():
    saved = report()
    before = deepcopy(saved)
    rows = supplier_rows(saved['document'])
    assert sum(r['count'] for r in rows) == 3
    assert {r['currency']: str(r['amount']) for r in rows} == {'SAR': '500', 'USD': '100'}
    assert sum(r['missing'] for r in rows) == 1
    assert chart_values(saved['document'], 'risk')['Not yet rated'] == 1
    html = render_business_html(saved)
    assert 'Supporting audit detail' not in html
    assert 'Detailed records and checks are available in the Excel download.' in html
    assert 'Checks were incomplete' in html
    assert 'SAR 500.00; USD 100.00' in html
    assert 'data-chart="issues"' in html
    assert 'Possible duplicate payments' in html
    assert 'Detailed Medium and High Risk Transactions' in html
    book = load_workbook(BytesIO(build_business_workbook(saved)))
    assert book.sheetnames[0] == 'Dashboard'
    assert book['Dashboard']['B7'].value == 3
    assert len(book['Dashboard']._charts) == 5
    assert sum(r['Transactions'] for r in schedule(book,'Risk Analysis',['Share of population'])) == 3
    assert isinstance(schedule(book,'Risk Analysis',['Supplier'])[0]['Recorded value'], (int,float))
    assert isinstance(schedule(book,'Risk Analysis',['Supplier'])[0]['Supplier'], str)
    reader = PdfReader(BytesIO(build_business_pdf(saved)))
    text = '\n'.join(page.extract_text() for page in reader.pages)
    for label in ['Business Audit Report', 'Accounting control violations', 'Detailed Medium and High Risk Transactions', 'Evidence extracted']:
        assert label in text
    assert saved == before
