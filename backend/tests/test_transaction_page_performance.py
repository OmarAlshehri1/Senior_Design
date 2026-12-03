from app.repositories import supabase_transactions as repo
import pytest


def test_saved_evaluations_skip_all_fallback_context_and_pending_rows_skip_snapshots(monkeypatch):
    observed=[]
    monkeypatch.setattr(repo,'get_processing_statuses',lambda ids:{'pending':'PROCESSING'})
    monkeypatch.setattr(repo,'get_latest_transaction_evaluations',lambda ids:observed.append(ids) or {'saved':{'rule_status':'PASSED','rule_score':0,'rule_results':[]}})
    for name in ['get_latest_transaction_anomaly_scores','get_latest_transaction_risk_scores','get_latest_transaction_explanations']:
        monkeypatch.setattr(repo,name,lambda ids:observed.append(ids) or {})
    for name in ['get_duplicate_payment_counts','get_invoice_splitting_contexts','get_ghost_vendor_contexts']:
        monkeypatch.setattr(repo,name,lambda ids:pytest.fail('Saved evaluations need no fallback context'))
    rows=repo.enrich_transaction_rows([{'id':'saved'},{'id':'pending'}])
    assert observed==[['saved']]*4
    assert rows[0]['rule_score']==0
    assert rows[1]['processing_status']=='PROCESSING' and rows[1]['risk_score'] is None


def test_missing_evaluations_request_context_only_for_authorized_legacy_rows(monkeypatch):
    seen=[]
    monkeypatch.setattr(repo,'get_processing_statuses',lambda ids:{})
    monkeypatch.setattr(repo,'get_latest_transaction_evaluations',lambda ids:{'saved':{'rule_status':'PASSED','rule_score':0,'rule_results':[]}})
    for name in ['get_latest_transaction_anomaly_scores','get_latest_transaction_risk_scores','get_latest_transaction_explanations']:
        monkeypatch.setattr(repo,name,lambda ids:{})
    for name in ['get_duplicate_payment_counts','get_invoice_splitting_contexts','get_ghost_vendor_contexts']:
        monkeypatch.setattr(repo,name,lambda ids:seen.append(ids) or {})
    assert len(repo.enrich_transaction_rows([{'id':'saved'},{'id':'legacy'}]))==2
    assert seen==[['legacy']]*3
