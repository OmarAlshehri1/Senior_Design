from fastapi.testclient import TestClient

from app.main import app
from app.repositories.analytics import list_audit_rules
from app.services.identity import get_current_user


def test_analytics_routes_require_authentication():
    app.dependency_overrides.clear()
    try:
        with TestClient(app) as client:
            for path in ("/api/v1/dashboard/summary", "/api/v1/dashboard/categories", "/api/v1/audit-rules", "/api/v1/analytics"):
                assert client.get(path).status_code == 401
    finally:
        app.dependency_overrides.clear()


def test_analytics_routes_bind_actor_and_validate_period(monkeypatch):
    actor_id = "00000000-0000-0000-0000-000000000111"
    app.dependency_overrides[get_current_user] = lambda: {"id": actor_id, "role": "SUPERVISOR", "account_status": "ACTIVE"}
    calls = []
    monkeypatch.setattr("app.api.analytics.analytics.get_dashboard_summary", lambda **values: calls.append(("summary", values)) or {"total_transactions": 2})
    monkeypatch.setattr("app.api.analytics.analytics.get_dashboard_categories", lambda **values: calls.append(("categories", values)) or {"items": [], "total_transactions": 0})
    monkeypatch.setattr("app.api.analytics.analytics.get_analytics", lambda **values: calls.append(("analytics", values)) or {"period_days": values["period_days"]})
    monkeypatch.setattr("app.api.analytics.analytics.list_audit_rules", lambda: {"items": []})
    try:
        with TestClient(app) as client:
            assert client.get("/api/v1/dashboard/summary").json()["total_transactions"] == 2
            assert client.get('/api/v1/dashboard/categories').json()['total_transactions'] == 0
            assert client.get("/api/v1/audit-rules").json() == {"items": []}
            assert client.get("/api/v1/analytics?period=7_DAYS").json() == {"period_days": 7}
            assert client.get("/api/v1/analytics?period=14_DAYS").status_code == 422
        assert calls == [
            ("summary", {"actor_id": actor_id}),
            ("categories", {"actor_id": actor_id}),
            ("analytics", {"actor_id": actor_id, "period_days": 7}),
        ]
    finally:
        app.dependency_overrides.clear()


def test_audit_rule_catalog_matches_the_five_versioned_rule_definitions():
    items = list_audit_rules()["items"]
    assert {item["key"] for item in items} == {
        "segregation_of_duties", "approval_limits", "duplicate_payment",
        "invoice_splitting", "ghost_vendors",
    }
    assert all(item["enabled"] and item["version"] and (item["required_fields"] or item["required_any_of"]) for item in items)


def test_amount_bands_bind_actor_and_refuse_auditors(monkeypatch):
    actor_id = "00000000-0000-0000-0000-000000000112"
    calls = []
    bands = {"currency": "USD", "excluded_other_currency": 2, "bands": [
        {"lower": 0, "upper": 1000, "transactions": 3, "total_amount": 900, "low": 2, "medium": 1, "high": 0, "unscored": 0}]}
    monkeypatch.setattr("app.api.analytics.analytics.get_dashboard_amount_bands", lambda **values: calls.append(values) or bands)
    try:
        app.dependency_overrides.clear()
        with TestClient(app) as client:
            assert client.get("/api/v1/dashboard/amount-bands").status_code == 401
        for role in ("SUPERVISOR", "ADMIN"):
            app.dependency_overrides[get_current_user] = lambda role=role: {"id": actor_id, "role": role, "account_status": "ACTIVE"}
            with TestClient(app) as client:
                assert client.get("/api/v1/dashboard/amount-bands").json() == bands
        app.dependency_overrides[get_current_user] = lambda: {"id": actor_id, "role": "AUDITOR", "account_status": "ACTIVE"}
        with TestClient(app) as client:
            assert client.get("/api/v1/dashboard/amount-bands").status_code == 403
        assert calls == [{"actor_id": actor_id}, {"actor_id": actor_id}]
    finally:
        app.dependency_overrides.clear()


def test_amount_band_repository_rejects_malformed_results(monkeypatch):
    import pytest
    from app.repositories import analytics, identity
    monkeypatch.setattr(identity, "rpc", lambda name, **payload: {"bands": "nope"})
    with pytest.raises(identity.IdentityError):
        analytics.get_dashboard_amount_bands(actor_id="x")
    seen = []
    monkeypatch.setattr(identity, "rpc", lambda name, **payload: seen.append((name, payload)) or {"bands": []})
    assert analytics.get_dashboard_amount_bands(actor_id="x") == {"bands": []}
    assert seen == [("get_dashboard_amount_bands", {"p_actor": "x"})]


def test_work_progress_binds_the_authenticated_actor_for_every_role(monkeypatch):
    actor_id = "00000000-0000-0000-0000-000000000113"
    calls = []
    progress = {"scope": "OWN", "team": None, "alerts": {"unassigned": None, "in_review": 4, "reviewed": 3, "assigned": 7},
                "cases": {"total": 1, "open": 1, "investigating": 0, "escalated": 0, "resolved": 0,
                          "resolution_requested": 0, "closed": 0, "overdue": 0}, "members": []}
    monkeypatch.setattr("app.api.analytics.analytics.get_dashboard_work_progress", lambda **values: calls.append(values) or progress)
    try:
        app.dependency_overrides.clear()
        with TestClient(app) as client:
            assert client.get("/api/v1/dashboard/work-progress").status_code == 401
        for role in ("AUDITOR", "SUPERVISOR", "ADMIN"):
            app.dependency_overrides[get_current_user] = lambda role=role: {"id": actor_id, "role": role, "account_status": "ACTIVE"}
            with TestClient(app) as client:
                # No query parameter can widen the scope: the actor id is the only input.
                assert client.get(f"/api/v1/dashboard/work-progress?team_id=x&actor={actor_id[:-1]}9").json() == progress
        assert calls == [{"actor_id": actor_id}] * 3
    finally:
        app.dependency_overrides.clear()


def test_work_progress_repository_rejects_malformed_results(monkeypatch):
    import pytest
    from app.repositories import analytics, identity
    for bad in (None, [], {"alerts": {}, "cases": {}}, {"alerts": {}, "cases": None, "members": []}):
        monkeypatch.setattr(identity, "rpc", lambda name, bad=bad, **payload: bad)
        with pytest.raises(identity.IdentityError):
            analytics.get_dashboard_work_progress(actor_id="x")
    seen = []
    good = {"alerts": {}, "cases": {}, "members": []}
    monkeypatch.setattr(identity, "rpc", lambda name, **payload: seen.append((name, payload)) or good)
    assert analytics.get_dashboard_work_progress(actor_id="x") == good
    assert seen == [("get_dashboard_work_progress", {"p_actor": "x"})]
