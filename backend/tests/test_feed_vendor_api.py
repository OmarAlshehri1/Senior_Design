from datetime import datetime, timezone

from fastapi.testclient import TestClient

from app.main import app
from app.services.identity import get_current_user

client = TestClient(app)


def test_vendor_report_passes_normalized_period_to_read_only_rpc(monkeypatch):
    calls = []
    monkeypatch.setenv('FEED_REVIEW_ENABLED', 'true')
    monkeypatch.setattr('app.api.feed_review.identity.rpc', lambda name, **values: calls.append((name, values)) or {'vendors': []})
    response = client.get('/api/v1/feed-review/vendors', params={'source_id': 'SYNTHETIC-A',
        'period_start': '2026-12-04T00:00:00+03:00', 'period_end': '2026-12-05T00:00:00+03:00'})
    assert response.status_code == 200 and response.json() == {'vendors': []}
    name, values = calls[0]
    assert name == 'read_feed_vendor_report'
    assert values['p_source'] == 'SYNTHETIC-A'
    assert datetime.fromisoformat(values['p_start']) == datetime(2026, 12, 3, 21, tzinfo=timezone.utc)
    assert datetime.fromisoformat(values['p_end']) == datetime(2026, 12, 4, 21, tzinfo=timezone.utc)
    client.get('/api/v1/feed-review/vendors', params={'source_id': 'SYNTHETIC-A'})
    assert calls[1][1]['p_start'] is None and calls[1][1]['p_end'] is None


def test_vendor_report_rejects_auditors_and_half_periods(monkeypatch):
    monkeypatch.setenv('FEED_REVIEW_ENABLED', 'true')
    monkeypatch.setattr('app.api.feed_review.identity.rpc', lambda name, **values: (_ for _ in ()).throw(AssertionError('no RPC')))
    assert client.get('/api/v1/feed-review/vendors', params={'source_id': 'S', 'period_start': '2026-12-04T00:00:00+03:00'}).status_code == 422
    app.dependency_overrides[get_current_user] = lambda: {'id': 'auditor-id', 'role': 'AUDITOR', 'account_status': 'ACTIVE'}
    try:
        assert client.get('/api/v1/feed-review/vendors', params={'source_id': 'S'}).status_code == 403
    finally:
        app.dependency_overrides.pop(get_current_user, None)
