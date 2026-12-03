from tests.workbook_helpers import schedule
from datetime import datetime, timezone
from io import BytesIO
from openpyxl import load_workbook
import pytest
from app.services.report_periods import normalize_report_period
from app.services import business_reports
from tests.test_business_reports import source, REPORT_ID


def dt(value):return datetime.fromisoformat(value)


def test_riyadh_full_days_custom_times_and_future_validation():
    now=dt('2026-12-03T08:00:00+00:00')
    start,end=normalize_report_period(dt('2026-11-01T00:00:00+03:00'),dt('2026-12-01T00:00:00+03:00'),now=now)
    assert start.isoformat()=='2026-10-31T21:00:00+00:00'
    assert end.isoformat()=='2026-11-30T21:00:00+00:00'
    for first,last in [('2026-11-02T00:00:00','2026-11-03T00:00:00'),('2026-11-03T12:00:00+03:00','2026-11-03T09:00:00+03:00'),('2026-12-04T00:00:00+03:00','2026-12-05T00:00:00+03:00')]:
        with pytest.raises(ValueError):normalize_report_period(dt(first),dt(last),now=now)
    normalize_report_period(dt('2026-12-03T00:00:00+03:00'),dt('2026-12-04T00:00:00+03:00'),now=now)


def test_range_generation_passes_exact_instants_and_all_exports_show_riyadh(monkeypatch):
    calls=[]
    def rpc(name,**kwargs):
        calls.append((name,kwargs))
        if name=='get_business_report_range_source':
            data=source();data.update(period_start=kwargs['p_start'],period_end=kwargs['p_end']);return data
        return {'id':REPORT_ID,'document':kwargs['p_document']}
    monkeypatch.setattr(business_reports.identity,'rpc',rpc)
    saved=business_reports.generate_business_report(actor_id='admin',period_start=dt('2026-11-01T09:30:00+03:00'),period_end=dt('2026-11-30T17:00:00+03:00'),use_gemini=False)
    assert calls[0]==('get_business_report_range_source',{'p_actor':'admin','p_start':'2026-11-01T06:30:00+00:00','p_end':'2026-11-30T14:00:00+00:00'})
    html=business_reports.render_business_html(saved)
    assert '01 Nov 2026, 09:30 Riyadh' in html and '30 Nov 2026, 17:00 Riyadh' in html
    book=load_workbook(BytesIO(business_reports.build_business_workbook(saved)))
    assert '01 Nov 2026, 09:30 Riyadh' in book['Dashboard']['B3'].value


def test_summary_view_is_explicit_omits_only_evidence_and_preserves_full_export_source(monkeypatch):
    from copy import deepcopy
    from fastapi.testclient import TestClient
    from app.main import app
    from app.api import business_reports as api
    from tests.test_business_reports import report
    saved=report();before=deepcopy(saved)
    monkeypatch.setattr(api,'read_business_reports',lambda **kwargs:saved)
    client=TestClient(app)
    full=client.get(f'/api/v1/reports/business/{REPORT_ID}').json()
    compact=client.get(f'/api/v1/reports/business/{REPORT_ID}?view=summary').json()
    assert 'evidence' in full['document'] and 'evidence' not in compact['document']
    assert compact['evidence_available'] is True
    assert compact['document']['metrics']==full['document']['metrics']
    assert saved==before


def test_risk_trend_uses_riyadh_transaction_dates_and_only_recorded_scores():
    data=source()
    data['transactions'][0]['timestamp']='2026-11-01T20:59:00Z'
    data['transactions'][1]['timestamp']='2026-11-01T21:00:00Z'
    doc=business_reports.build_document(data,recipient='Management',sender='System',data_context='DEMONSTRATION')
    assert doc['risk_trend']==[{'date':'2026-11-01','transactions':1,'average_risk_score':'88.00'},
        {'date':'2026-11-02','transactions':1,'average_risk_score':'60.00'}]
    book=load_workbook(BytesIO(business_reports.build_business_workbook({'id':REPORT_ID,'document':doc})))
    assert any(type(c).__name__=='LineChart' for c in book['Risk Analysis']._charts)
