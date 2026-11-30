"""Explicit Admin/Supervisor audit-scope assignments for Auditors.

Authorization lives in the database RPCs (team scope, active Auditor target,
referenced targets). The role dependencies here only reject obviously
ineligible callers early; they never widen access.
"""
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from starlette.concurrency import run_in_threadpool

from app.repositories import identity
from app.repositories.supabase_transactions import SupabaseConfigurationError
from app.services.identity import get_current_user, require_roles

router = APIRouter(prefix="/audit-scope", tags=["audit-scope"], dependencies=[Depends(get_current_user)])
manager = require_roles("SUPERVISOR", "ADMIN")
ScopeType = Literal["TRANSACTION", "VENDOR", "CATEGORY"]


class AssignmentInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    scope_type: ScopeType
    target: str = Field(min_length=1, max_length=200)

    @field_validator("target")
    @classmethod
    def printable_target(cls, value):
        if not value.strip() or any(ord(char) < 32 or ord(char) == 127 for char in value):
            raise ValueError("A printable target identifier is required.")
        return value


async def _rpc(name: str, **payload):
    try:
        return await run_in_threadpool(identity.rpc, name, **payload)
    except identity.IdentityError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.code) from exc
    except SupabaseConfigurationError as exc:
        raise HTTPException(503, detail="AUDIT_SCOPE_UNAVAILABLE") from exc


def _private(response: Response):
    response.headers["Cache-Control"] = "no-store"


@router.get("/auditors/{auditor_id}")
async def list_assignments(auditor_id: UUID, response: Response, user: dict = Depends(get_current_user)):
    # An Auditor may read only their own scope; the RPC enforces this and team scope for managers.
    if user["role"] == "AUDITOR" and str(auditor_id) != user["id"]:
        raise HTTPException(403, detail="FORBIDDEN")
    _private(response)
    return await _rpc("list_audit_scope_assignments", p_actor=user["id"], p_auditor=str(auditor_id))


@router.post("/auditors/{auditor_id}", status_code=201, dependencies=[Depends(manager)])
async def assign(auditor_id: UUID, body: AssignmentInput, response: Response, user: dict = Depends(get_current_user)):
    _private(response)
    return await _rpc("assign_audit_scope", p_actor=user["id"], p_auditor=str(auditor_id),
                      p_scope_type=body.scope_type, p_target=body.target)


@router.delete("/assignments/{assignment_id}", dependencies=[Depends(manager)])
async def revoke(assignment_id: UUID, response: Response, user: dict = Depends(get_current_user)):
    _private(response)
    return await _rpc("revoke_audit_scope", p_actor=user["id"], p_assignment=str(assignment_id))


@router.get("/targets", dependencies=[Depends(manager)])
async def search_targets(response: Response, scope_type: ScopeType,
                         search: str | None = Query(default=None, max_length=100),
                         limit: int = Query(default=20, ge=1, le=50),
                         user: dict = Depends(get_current_user)):
    _private(response)
    return await _rpc("search_audit_scope_targets", p_actor=user["id"], p_scope_type=scope_type,
                      p_search=search.strip() if search else None, p_limit=limit)
