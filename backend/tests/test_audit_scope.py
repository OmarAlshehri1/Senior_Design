from fastapi.testclient import TestClient

from app.main import app
from app.repositories.identity import IdentityError
from app.services.identity import get_current_user

client = TestClient(app)
AUDITOR = "10000000-0000-4000-8000-000000000003"
OTHER_AUDITOR = "10000000-0000-4000-8000-000000000004"
ASSIGNMENT = "10000000-0000-4000-8000-0000000000aa"


def as_user(role, user_id="actor-1"):
    app.dependency_overrides[get_current_user] = lambda: {"id": user_id, "role": role, "account_status": "ACTIVE"}


def teardown_function():
    app.dependency_overrides.pop(get_current_user, None)


def recorder(monkeypatch, result=None):
    calls = []
    monkeypatch.setattr("app.api.audit_scope.identity.rpc",
                        lambda name, **kwargs: calls.append({"name": name, **kwargs}) or (result if result is not None else {"items": []}))
    return calls


def test_supervisor_assignment_is_bound_to_actor_and_database_policy(monkeypatch):
    calls = recorder(monkeypatch, {"id": ASSIGNMENT})
    as_user("SUPERVISOR", "supervisor-1")
    response = client.post(f"/api/v1/audit-scope/auditors/{AUDITOR}", json={"scope_type": "VENDOR", "target": "42"})
    assert response.status_code == 201
    assert response.headers["cache-control"] == "no-store"
    assert calls == [{"name": "assign_audit_scope", "p_actor": "supervisor-1", "p_auditor": AUDITOR,
                      "p_scope_type": "VENDOR", "p_target": "42"}]


def test_admin_can_revoke_and_search_targets(monkeypatch):
    calls = recorder(monkeypatch)
    as_user("ADMIN", "admin-1")
    assert client.delete(f"/api/v1/audit-scope/assignments/{ASSIGNMENT}").status_code == 200
    assert client.get("/api/v1/audit-scope/targets", params={"scope_type": "CATEGORY", "search": " office "}).status_code == 200
    assert calls == [
        {"name": "revoke_audit_scope", "p_actor": "admin-1", "p_assignment": ASSIGNMENT},
        {"name": "search_audit_scope_targets", "p_actor": "admin-1", "p_scope_type": "CATEGORY", "p_search": "office", "p_limit": 20},
    ]


def test_auditor_cannot_manage_scope_or_search(monkeypatch):
    calls = recorder(monkeypatch)
    as_user("AUDITOR", AUDITOR)
    assert client.post(f"/api/v1/audit-scope/auditors/{AUDITOR}", json={"scope_type": "CATEGORY", "target": "Travel"}).status_code == 403
    assert client.delete(f"/api/v1/audit-scope/assignments/{ASSIGNMENT}").status_code == 403
    assert client.get("/api/v1/audit-scope/targets", params={"scope_type": "VENDOR"}).status_code == 403
    assert calls == []


def test_auditor_reads_only_own_scope(monkeypatch):
    calls = recorder(monkeypatch, {"items": [], "can_manage": False})
    as_user("AUDITOR", AUDITOR)
    assert client.get(f"/api/v1/audit-scope/auditors/{OTHER_AUDITOR}").status_code == 403
    assert calls == []
    assert client.get(f"/api/v1/audit-scope/auditors/{AUDITOR}").status_code == 200
    assert calls == [{"name": "list_audit_scope_assignments", "p_actor": AUDITOR, "p_auditor": AUDITOR}]


def test_database_denials_and_conflicts_are_mapped(monkeypatch):
    as_user("SUPERVISOR", "supervisor-1")
    for error, status in [(IdentityError("FORBIDDEN", 403), 403), (IdentityError("CONFLICT", 409), 409),
                          (IdentityError("NOT_FOUND", 404), 404), (IdentityError("VALIDATION_ERROR", 422), 422)]:
        monkeypatch.setattr("app.api.audit_scope.identity.rpc", lambda *_a, error=error, **_k: (_ for _ in ()).throw(error))
        response = client.post(f"/api/v1/audit-scope/auditors/{AUDITOR}", json={"scope_type": "TRANSACTION", "target": "TR-1"})
        assert response.status_code == status
        assert response.json()["detail"] == error.code


def test_payload_validation_rejects_free_form_scope(monkeypatch):
    calls = recorder(monkeypatch)
    as_user("ADMIN", "admin-1")
    for body in [{"scope_type": "DEPARTMENT", "target": "Travel"}, {"scope_type": "VENDOR", "target": ""},
                 {"scope_type": "VENDOR", "target": "42", "auditor_id": AUDITOR}, {"scope_type": "CATEGORY", "target": "a\x00b"},
                 {"scope_type": "CATEGORY", "target": "x" * 201}]:
        assert client.post(f"/api/v1/audit-scope/auditors/{AUDITOR}", json=body).status_code == 422
    assert client.post("/api/v1/audit-scope/auditors/not-a-uuid", json={"scope_type": "VENDOR", "target": "1"}).status_code == 422
    assert client.get("/api/v1/audit-scope/targets", params={"scope_type": "VENDOR", "limit": 500}).status_code == 422
    assert calls == []


def test_unauthenticated_requests_are_rejected():
    app.dependency_overrides.clear()
    with TestClient(app) as anonymous:
        assert anonymous.get(f"/api/v1/audit-scope/auditors/{AUDITOR}").status_code == 401
        assert anonymous.post(f"/api/v1/audit-scope/auditors/{AUDITOR}", json={"scope_type": "VENDOR", "target": "1"}).status_code == 401
        assert anonymous.get("/api/v1/audit-scope/targets", params={"scope_type": "VENDOR"}).status_code == 401
