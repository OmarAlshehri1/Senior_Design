from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.repositories.identity import IdentityError
from app.services.identity import get_current_user
from app.services.case_evidence import EvidenceError, scan_clean_file, validate_filename


client = TestClient(app)
CASE_ID = str(uuid4())


@pytest.fixture(autouse=True)
def forbid_hosted_case_requests(monkeypatch):
    monkeypatch.setattr('app.repositories.identity.request',lambda *a,**k:pytest.fail('Unmocked hosted persistence is forbidden'))


def test_evidence_validation_checks_signature_and_normalizes_path(monkeypatch):
    assert validate_filename(r"folder\report.pdf", "application/pdf", b"%PDF-1.7") == ("report.pdf", ".pdf")
    with pytest.raises(EvidenceError) as invalid_type:
        validate_filename("payload.exe", "application/octet-stream", b"MZ")
    assert invalid_type.value.code == "UNSAFE_EVIDENCE_TYPE"
    with pytest.raises(EvidenceError) as mismatch:
        validate_filename("report.pdf", "application/pdf", b"not a pdf")
    assert mismatch.value.code == "EVIDENCE_MIME_MISMATCH"


def test_evidence_scanner_rejects_infected_files_without_shell(monkeypatch):
    monkeypatch.setenv("CASE_ANTIVIRUS_EXECUTABLE", "clamscan")
    seen = {}

    def infected(arguments, **kwargs):
        seen["arguments"] = arguments
        seen["kwargs"] = kwargs
        return type("Result", (), {"returncode": 1})()

    monkeypatch.setattr("app.services.case_evidence.subprocess.run", infected)
    with pytest.raises(EvidenceError) as rejected:
        scan_clean_file(b"%PDF-1.7", ".pdf")
    assert rejected.value.code == "EVIDENCE_REJECTED_BY_SCANNER"
    assert seen["arguments"][1] == "--no-summary"
    assert "--official-db-only=yes" in seen["arguments"]
    assert "--fail-if-cvd-older-than=7" in seen["arguments"]
    assert "--alert-exceeds-max=yes" in seen["arguments"]
    assert "--alert-encrypted=yes" in seen["arguments"]
    assert seen["kwargs"].get("shell", False) is False


def test_case_list_uses_authenticated_actor_and_scoped_rpc(monkeypatch):
    received = {}
    monkeypatch.setattr("app.api.cases.cases.list_cases", lambda **kwargs: received.update(kwargs) or {"items": [], "total": 0})
    app.dependency_overrides[get_current_user] = lambda: {"id": "auditor-1", "role": "AUDITOR", "account_status": "ACTIVE"}
    try:
        response = client.get("/api/v1/cases?page=2&page_size=20&status=OPEN&priority=HIGH&search=case")
    finally:
        app.dependency_overrides.pop(get_current_user, None)
    assert response.status_code == 200
    assert received == {"actor_id": "auditor-1", "page": 2, "page_size": 20,
                        "status": "OPEN", "priority": "HIGH", "search": "case"}


def test_case_creation_forwards_only_validated_explicit_source(monkeypatch):
    received = {}
    monkeypatch.setattr("app.api.cases.cases.create_case", lambda **kwargs: received.update(kwargs) or {"id": "case-1"})
    app.dependency_overrides[get_current_user] = lambda: {"id": "supervisor-1", "role": "SUPERVISOR", "account_status": "ACTIVE"}
    try:
        response = client.post("/api/v1/cases", json={
            "source_type": "ALERT", "source_id": "AL-1", "title": "Review issue",
            "description": "Investigate the issue", "priority": "HIGH", "department": "Audit",
        })
    finally:
        app.dependency_overrides.pop(get_current_user, None)
    assert response.status_code == 200
    assert received == {"actor_id": "supervisor-1", "p_source_type": "ALERT", "p_source_id": "AL-1",
                        "p_title": "Review issue", "p_description": "Investigate the issue",
                        "p_priority": "HIGH", "p_department": "Audit", "p_assigned_to": None}


def test_case_closure_decision_is_supervisor_or_admin_only():
    app.dependency_overrides[get_current_user] = lambda: {"id": "auditor-1", "role": "AUDITOR", "account_status": "ACTIVE"}
    try:
        response = client.post(f"/api/v1/cases/{CASE_ID}/closure-decision", json={"approve": True})
    finally:
        app.dependency_overrides.pop(get_current_user, None)
    assert response.status_code == 403


def test_case_closure_request_is_auditor_only():
    app.dependency_overrides[get_current_user] = lambda: {"id": "supervisor-1", "role": "SUPERVISOR", "account_status": "ACTIVE"}
    try:
        response = client.post(f"/api/v1/cases/{CASE_ID}/closure-request", json={
            "outcome": "NO_ISSUE_FOUND", "note": "Investigation complete",
        })
    finally:
        app.dependency_overrides.pop(get_current_user, None)
    assert response.status_code == 403


def test_evidence_upload_fails_closed_without_private_storage_and_scanner(monkeypatch):
    monkeypatch.delenv("CASE_EVIDENCE_BUCKET", raising=False)
    monkeypatch.delenv("CASE_ANTIVIRUS_EXECUTABLE", raising=False)
    app.dependency_overrides[get_current_user] = lambda: {"id": "auditor-1", "role": "AUDITOR", "account_status": "ACTIVE"}
    try:
        response = client.post(f"/api/v1/cases/{CASE_ID}/evidence?category=DOCUMENT", content=b"%PDF-1.7",
            headers={"X-File-Name": "evidence.pdf", "Content-Type": "application/pdf"})
    finally:
        app.dependency_overrides.pop(get_current_user, None)
    assert response.status_code == 503
    assert response.json()["detail"] == "EVIDENCE_STORAGE_OR_SCANNER_UNAVAILABLE"


def test_evidence_upload_rejects_public_or_unavailable_bucket(monkeypatch):
    monkeypatch.setenv("CASE_EVIDENCE_BUCKET", "case-evidence")
    monkeypatch.setenv('CASE_EVIDENCE_QUARANTINE_ENABLED','true')
    monkeypatch.setenv("CASE_ANTIVIRUS_EXECUTABLE", "clamscan")
    monkeypatch.setattr("app.api.cases.case_storage.bucket_available", lambda _bucket: False)
    app.dependency_overrides[get_current_user] = lambda: {"id": "auditor-1", "role": "AUDITOR", "account_status": "ACTIVE"}
    try:
        response = client.post(f"/api/v1/cases/{CASE_ID}/evidence?category=DOCUMENT", content=b"%PDF-1.7",
            headers={"X-File-Name": "evidence.pdf", "Content-Type": "application/pdf"})
    finally:
        app.dependency_overrides.pop(get_current_user, None)
    assert response.status_code == 503
    assert response.json()["detail"] == "PRIVATE_EVIDENCE_BUCKET_UNAVAILABLE"


def test_case_storage_denial_maps_to_safe_http_error(monkeypatch):
    monkeypatch.setattr("app.api.cases.cases.list_cases", lambda **_kwargs: (_ for _ in ()).throw(IdentityError("FORBIDDEN", 403)))
    app.dependency_overrides[get_current_user] = lambda: {"id": "auditor-1", "role": "AUDITOR", "account_status": "ACTIVE"}
    try:
        response = client.get("/api/v1/cases")
    finally:
        app.dependency_overrides.pop(get_current_user, None)
    assert response.status_code == 403
    assert response.json()["detail"] == "FORBIDDEN"


def test_case_payload_rejects_unknown_fields():
    response = client.post("/api/v1/cases", json={
        "source_type": "ALERT", "source_id": "AL-1", "title": "Case",
        "description": "Description", "priority": "HIGH", "is_admin": True,
    })
    assert response.status_code == 422


def _as(role, actor="actor-1"):
    app.dependency_overrides[get_current_user] = lambda: {"id": actor, "role": role, "account_status": "ACTIVE"}


def test_case_bundle_includes_scoped_participants(monkeypatch):
    monkeypatch.setattr("app.api.cases.cases.get_case", lambda **kwargs: {"case": {"id": CASE_ID}})
    seen = {}
    monkeypatch.setattr("app.api.cases.cases.list_participants",
                        lambda **kwargs: seen.update(kwargs) or {"collaborators": [{"name": "Saad"}]})
    _as("AUDITOR", "auditor-2")
    try:
        response = client.get(f"/api/v1/cases/{CASE_ID}")
    finally:
        app.dependency_overrides.pop(get_current_user, None)
    assert response.status_code == 200
    assert seen == {"actor_id": "auditor-2", "case_id": CASE_ID}
    assert response.json()["participants"] == {"collaborators": [{"name": "Saad"}]}


def test_case_participants_degrade_to_null_without_collaboration_rpc(monkeypatch):
    from app.repositories import cases as repository

    def missing(*args, **kwargs):
        raise IdentityError("AUTH_UNAVAILABLE")

    monkeypatch.setattr("app.repositories.cases.identity.rpc", missing)
    assert repository.list_participants(actor_id="a", case_id=CASE_ID) is None

    def denied(*args, **kwargs):
        raise IdentityError("FORBIDDEN", 403)

    monkeypatch.setattr("app.repositories.cases.identity.rpc", denied)
    with pytest.raises(IdentityError):
        repository.list_participants(actor_id="a", case_id=CASE_ID)


def test_adding_and_removing_collaborators_is_supervisor_or_admin_only(monkeypatch):
    calls = []
    monkeypatch.setattr("app.api.cases.cases.add_participant", lambda **kwargs: calls.append(("add", kwargs)) or {"id": "p1"})
    monkeypatch.setattr("app.api.cases.cases.remove_participant", lambda **kwargs: calls.append(("remove", kwargs)) or {"id": "p1"})
    user_id = str(uuid4())
    try:
        _as("AUDITOR")
        assert client.post(f"/api/v1/cases/{CASE_ID}/participants", json={"user_id": user_id}).status_code == 403
        assert client.delete(f"/api/v1/cases/{CASE_ID}/participants/{user_id}").status_code == 403
        _as("SUPERVISOR", "supervisor-1")
        assert client.post(f"/api/v1/cases/{CASE_ID}/participants", json={"user_id": user_id, "role": "x"}).status_code == 422
        assert client.post(f"/api/v1/cases/{CASE_ID}/participants", json={"user_id": user_id}).status_code == 200
        assert client.delete(f"/api/v1/cases/{CASE_ID}/participants/{user_id}").status_code == 200
    finally:
        app.dependency_overrides.pop(get_current_user, None)
    assert calls == [("add", {"actor_id": "supervisor-1", "case_id": CASE_ID, "user_id": user_id}),
                     ("remove", {"actor_id": "supervisor-1", "case_id": CASE_ID, "user_id": user_id})]


def test_case_comment_publishes_payload_free_change_signal(monkeypatch):
    monkeypatch.setattr("app.api.cases.cases.add_comment", lambda **kwargs: {"id": 1, "message": "secret text"})
    published = []

    async def publish():
        published.append("cases.changed")

    monkeypatch.setattr("app.api.cases.alert_manager.publish_cases_changed", publish)
    _as("AUDITOR")
    try:
        response = client.post(f"/api/v1/cases/{CASE_ID}/comments", json={"message": "Checked"})
    finally:
        app.dependency_overrides.pop(get_current_user, None)
    assert response.status_code == 200 and published == ["cases.changed"]


def test_denied_case_comment_publishes_nothing(monkeypatch):
    def denied(**kwargs):
        raise IdentityError("FORBIDDEN", 403)

    monkeypatch.setattr("app.api.cases.cases.add_comment", denied)
    published = []

    async def publish():
        published.append(True)

    monkeypatch.setattr("app.api.cases.alert_manager.publish_cases_changed", publish)
    _as("AUDITOR")
    try:
        response = client.post(f"/api/v1/cases/{CASE_ID}/comments", json={"message": "Checked"})
    finally:
        app.dependency_overrides.pop(get_current_user, None)
    assert response.status_code == 403 and published == []
