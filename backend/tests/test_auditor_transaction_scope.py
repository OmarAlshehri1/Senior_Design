"""HTTP boundaries; migrated PostgreSQL semantics are covered by auditor-transactions.test.mjs."""
from copy import deepcopy
import pytest
from fastapi.testclient import TestClient
from app.main import app
from app.repositories import auditor_transactions as scoped, identity, supabase_transactions as storage
from app.services.identity import get_current_user
A='10000000-0000-4000-8000-000000000003'
B='10000000-0000-4000-8000-000000000004'

def actor(role='AUDITOR', identifier=A):
    app.dependency_overrides[get_current_user]=lambda:{'id':identifier,'role':role,'account_status':'ACTIVE'}

def test_actor_bound_routes_no_global_fallback_or_shared_cache(monkeypatch):
    actor(); calls=[]
    def rpc(name,**payload):
        calls.append((name,payload))
        if payload.get('p_options'): return {'categories':['Assigned'],'risk_levels':[],'rule_statuses':[],'sorts':['newest']}
        return {'items':[],'total':0}
    monkeypatch.setattr(identity,'rpc',rpc)
    for name in ['list_transactions','get_transaction_by_id','get_transaction_filter_options']:
        monkeypatch.setattr('app.api.transactions.'+name,lambda *a,**kw:pytest.fail('Unscoped fallback'))
    with TestClient(app) as client:
        response=client.get('/api/v1/transactions?page=3&page_size=2&search=Assigned&sort_by=oldest&category=Assigned')
        assert response.status_code==200 and response.json()['total']==0
        assert response.headers['cache-control']=='no-store'
        assert calls[-1][1]['p_actor']==A and calls[-1][1]['p_page']==3 and calls[-1][1]['p_category']=='Assigned'
        assert client.get('/api/v1/transactions/filter-options').json()['categories']==['Assigned']
        for target in ['unknown','unauthorized']:
            response=client.get('/api/v1/transactions/'+target)
            assert response.status_code==404 and response.json()=={'detail':'Transaction not found.'}
        actor(identifier=B);client.get('/api/v1/transactions/filter-options');assert calls[-1][1]['p_actor']==B
    assert {name for name,_ in calls}=={'read_auditor_transactions'}

@pytest.mark.parametrize('role',['ADMIN','SUPERVISOR'])
def test_manager_repository_parity(monkeypatch,role):
    actor(role)
    monkeypatch.setattr('app.api.transactions.list_transactions',lambda **kw:([{'id':'global'}],7))
    monkeypatch.setattr('app.api.transactions.get_transaction_filter_options',lambda:{'categories':['Global']})
    monkeypatch.setattr('app.api.transactions.get_transaction_by_id',lambda identifier:{'id':identifier})
    monkeypatch.setattr(scoped,'read',lambda *a,**kw:pytest.fail('Unexpected scoped read'))
    with TestClient(app) as client:
        assert client.get('/api/v1/transactions').json()['total']==7
        assert client.get('/api/v1/transactions/filter-options').json()['categories']==['Global']
        assert client.get('/api/v1/transactions/any').json()['id']=='any'

@pytest.mark.parametrize('target',['/transactions','/transactions/filter-options','/transactions/guess'])
def test_storage_unavailable_fails_closed(monkeypatch,target):
    actor()
    def unavailable(*a,**kw): raise identity.IdentityError('AUTH_UNAVAILABLE')
    monkeypatch.setattr(identity,'rpc',unavailable)
    with TestClient(app) as client: assert client.get('/api/v1'+target).status_code==503

@pytest.mark.parametrize('value',[None,[],{}, {'items':None,'total':0},{'items':[],'total':True}])
def test_malformed_storage_fails_closed(monkeypatch,value):
    monkeypatch.setattr(identity,'rpc',lambda *a,**kw:value)
    with pytest.raises(identity.IdentityError): scoped.list_transactions(actor_id=A)

def test_denied_id_does_not_load_processing_or_evidence(monkeypatch):
    monkeypatch.setattr(identity,'rpc',lambda *a,**kw:{'items':[],'total':0})
    monkeypatch.setattr(storage,'enrich_transaction_rows',lambda *a:pytest.fail('Unauthorized enrichment'))
    assert scoped.get_by_id('secret',actor_id=A) is None

def test_authorized_only_enrichment_withholds_cross_transaction_evidence(monkeypatch):
    row={'id':'assigned','explanation':'SECRET OTHER ID','rule_results':[{'status':'FAILED','detail':'SECRET OTHER ID','evidence':{'matching_transaction_ids':['SECRET'],'historical_rows':[{'id':'SECRET'}],'matching_transaction_count':1,'eligible':True}}]}
    monkeypatch.setattr(identity,'rpc',lambda *a,**kw:{'items':[{'id':'assigned'}],'total':1})
    seen=[];monkeypatch.setattr(storage,'enrich_transaction_rows',lambda rows:seen.extend(rows) or [deepcopy(row)])
    result=scoped.get_by_id('assigned',actor_id=A)
    assert seen==[{'id':'assigned'}] and result['explanation'] is None and result['rule_results'][0]['detail'] is None
    assert result['rule_results'][0]['evidence']=={'matching_transaction_count':1,'eligible':True}
    assert 'SECRET' not in str(result)

def test_same_session_revocation_refetches_grants(monkeypatch):
    actor(); grants={A:True}
    monkeypatch.setattr(identity,'rpc',lambda *a,**kw:{'items':[{'id':'assigned'}],'total':1} if grants.get(kw['p_actor']) else {'items':[],'total':0})
    monkeypatch.setattr(storage,'enrich_transaction_rows',lambda rows:[{'id':rows[0]['id'],'rule_results':[]}])
    with TestClient(app) as client:
        assert client.get('/api/v1/transactions/assigned').status_code==200
        grants[A]=False;assert client.get('/api/v1/transactions/assigned').status_code==404

@pytest.mark.parametrize('role',['AUDITOR','ADMIN','SUPERVISOR'])
def test_analytics_gate_and_static_rules(monkeypatch,role):
    actor(role);monkeypatch.setattr('app.api.analytics.analytics.get_analytics',lambda **kw:{'period_days':30})
    with TestClient(app) as client:
        assert client.get('/api/v1/analytics').status_code==(403 if role=='AUDITOR' else 200)
        assert client.get('/api/v1/audit-rules').status_code==200

def test_dataset_count_scoped_and_nested_global_totals_removed(monkeypatch):
    actor();monkeypatch.setattr('app.api.primary_dataset.public_metadata',lambda:{'enabled':True,'id':1,'label':'Current','transaction_count':99999,'summary':{'total':99999},'nested':{'total':99999}})
    monkeypatch.setattr(identity,'rpc',lambda *a,**kw:{'items':[],'total':2})
    with TestClient(app) as client:
        result=client.get('/api/v1/system/dataset')
        assert result.status_code==200 and result.headers['cache-control']=='no-store'
        assert result.json()=={'enabled':True,'id':1,'label':'Current','transaction_count':2}

def test_report_import_gates_preserved():
    actor()
    with TestClient(app) as client:
        for target in ['/reports','/reports/business','/company-imports/history?source_id=arbitrary']:
            assert client.get('/api/v1'+target).status_code==403


@pytest.mark.parametrize('target',['/vendors','/vendors/V-1','/dashboard/summary','/dashboard/categories','/reviews/TRANSACTION/assigned'])
def test_alternate_scoped_reads_cannot_survive_identity_changes_in_http_caches(monkeypatch,target):
    actor()
    monkeypatch.setattr(identity,'rpc',lambda *a,**kw:{'items':[],'total':0})
    with TestClient(app) as client:
        response=client.get('/api/v1'+target)
        assert response.status_code==200
        assert response.headers['cache-control']=='no-store'
        assert 'authorization' in {value.strip().lower() for value in response.headers['vary'].split(',')}
