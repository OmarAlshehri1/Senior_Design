from tests.workbook_helpers import schedule
from copy import deepcopy
from io import BytesIO
import re

from pypdf import PdfReader
import pytest

from app.services.business_report_pdf import build_business_pdf
from app.services.business_reports import render_business_html, build_document
from tests.test_business_reports import report, source


def normalize(text):
    # Wide schedules wrap identifiers between glyphs as well as words.
    return re.sub(r'\s+', '', text)


def test_pdf_contains_plain_summary_and_safe_literal_text_without_technical_schedules(monkeypatch):
    saved = report()
    saved['document']['findings'][0]['analysis']['interpretation'] = 'Saved Gemini prose must remain identical in the downloaded memorandum.'
    saved['document']['narrative'].update(provider='GEMINI', status='GENERATED', model='gemini-3.8-flash')
    before = deepcopy(saved)
    monkeypatch.setattr('httpx.Client', lambda **kwargs: pytest.fail('PDF must not access network or regenerate narrative'))
    result = build_business_pdf(saved)
    assert result.startswith(b'%PDF-')
    reader = PdfReader(BytesIO(result))
    text = '\n'.join(p.extract_text() for p in reader.pages)
    for value in ['Business Audit Report', 'Executive Overview', 'Employee Performance',
                  'Cases and Investigations', 'Detailed Medium and High Risk Transactions',
                  'Findings and Recommendations', '03 Oct 2026, 03:00 Riyadh']:
        assert normalize(value) in normalize(text)
    assert '<script>alert(1)</script>' in normalize(text)
    assert 3 <= len(reader.pages) <= 5
    assert float(reader.pages[0].mediabox.width) < float(reader.pages[0].mediabox.height)
    assert all(float(p.mediabox.width) < float(p.mediabox.height) for p in reader.pages)
    assert 'Terms of Reference' not in text
    assert 'Saved Gemini prose' not in text
    assert not reader.trailer['/Root'].get('/OpenAction')
    assert all(not p.get('/Annots') for p in reader.pages)
    assert saved == before


def test_large_report_includes_every_medium_high_transaction_and_all_excel_detail():
    saved = report()
    transaction = saved['document']['evidence']['transactions'][0]
    transaction['rule_results'][0]['detail'] = ('Long recorded evidence requiring safe page splitting. ' * 150) + 'END-OF-LONG-EVIDENCE'
    data = source()
    data['transactions'] = [dict(deepcopy(transaction), id=f'TX-{index}', vendor_name=f'Supplier-{index:04}') for index in range(60)]
    saved['document'] = build_document(data, recipient='Management', sender='System', data_context='DEMONSTRATION')
    reader = PdfReader(BytesIO(build_business_pdf(saved)))
    text = normalize(''.join(p.extract_text() for p in reader.pages))
    assert len(reader.pages) > 5
    assert 'All60authorizedMediumandHighrisktransactionsareincluded' in text
    assert sum(f'Supplier-{index:04}' in text for index in range(60)) == 60
    assert 'END-OF-LONG-EVIDENCE' not in text
    from openpyxl import load_workbook
    book = load_workbook(BytesIO(__import__('app.services.business_reports', fromlist=['build_business_workbook']).build_business_workbook(saved)))
    assert sum(r['Significant finding'] for r in schedule(book,'Transactions',['Full transaction ID'])) == 60
    assert len(schedule(book,'Transactions',['Full transaction ID'])) == 60


def test_empty_period_pdf_explains_no_results_without_appendices():
    saved = report()
    data = source()
    data.update(transactions=[], alerts=[], cases=[])
    saved['document'] = build_document(data, recipient='Management', sender='System', data_context='DEMONSTRATION')
    reader = PdfReader(BytesIO(build_business_pdf(saved)))
    text = ''.join(p.extract_text() for p in reader.pages)
    assert 'No transactions were recorded' in text
    assert 'Appendix' not in text
    assert 'Draft' in text
