from fastapi import APIRouter, Depends, HTTPException, Response
from starlette.concurrency import run_in_threadpool

from app.services.identity import get_current_user
from app.repositories import auditor_transactions
from app.services.primary_dataset import public_metadata
from app.repositories.identity import IdentityError
from app.repositories.supabase_transactions import SupabaseConfigurationError
import httpx

router = APIRouter(prefix='/system', tags=['system'])


@router.get('/dataset')
async def dataset(response: Response, user: dict = Depends(get_current_user)):
    response.headers['Cache-Control'] = 'no-store'
    response.headers['Vary'] = 'Authorization'
    try:
        value = await run_in_threadpool(public_metadata)
        if user['role'] == 'AUDITOR' and value.get('enabled'):
            # Rebuild a bounded public shape; never pass nested organization summaries through.
            scoped = await run_in_threadpool(auditor_transactions.read, user['id'], p_page_size=1)
            value = {key: value[key] for key in ('enabled', 'id', 'label', 'currency', 'source_schema',
                     'simulation_enriched', 'model_version', 'model_status', 'ai_score_interpretation') if key in value}
            if type(scoped.get('total')) is not int or scoped['total'] < 0:
                raise IdentityError('TRANSACTION_SCOPE_UNAVAILABLE')
            value['transaction_count'] = scoped['total']
        return value
    except (IdentityError, SupabaseConfigurationError, ValueError, OSError, httpx.HTTPError) as exc:
        raise HTTPException(503, 'Primary dataset information is unavailable.') from exc
