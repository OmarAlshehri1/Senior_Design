"""Fail-closed actor-bound reads. No shared cache and no unscoped read fallback."""
from app.repositories import identity, supabase_transactions as transactions


def read(actor_id: str, **query):
    result = identity.rpc('read_auditor_transactions', p_actor=actor_id,
                          p_primary=transactions.primary_dataset_enabled(), **query)
    if not isinstance(result, dict):
        raise identity.IdentityError('TRANSACTION_SCOPE_UNAVAILABLE')
    return result


def filter_options(*, actor_id: str):
    result = read(actor_id, p_options=True)
    if not all(isinstance(result.get(key), list) for key in ('categories', 'risk_levels', 'rule_statuses', 'sorts')):
        raise identity.IdentityError('TRANSACTION_SCOPE_UNAVAILABLE')
    return result


def _restricted_evidence(row):
    # Scoring may use other transactions. Do not return free-form persisted text,
    # raw historical rows, matching IDs, or model explanations to assigned-only readers.
    row['explanation'] = None
    for rule in row.get('rule_results') or []:
        rule['detail'] = None
        evidence = rule.get('evidence') or {}
        safe_metrics = {'eligible', 'same_actor', 'amount_exceeds_limit', 'excess_amount', 'approval_limit',
                        'historical_context_available', 'historical_transaction_count', 'matching_transaction_count',
                        'window_total_amount', 'window_hours', 'vendor_registry_available', 'vendor_registered',
                        'vendor_active', 'current_payment_below_limit', 'manual_review_required'}
        rule['evidence'] = {key: value for key, value in evidence.items()
                            if key in safe_metrics and (value is None or isinstance(value, (bool, int, float)))}
    row['evidence_restricted'] = True
    return row


def list_transactions(*, actor_id: str, page=1, page_size=25, search=None, sort_by='newest',
                      risk=None, rule_status=None, category=None, uncategorized=False):
    result = read(actor_id, p_page=page, p_page_size=page_size, p_search=search, p_sort=sort_by,
                  p_risk=risk, p_rule_status=rule_status, p_category=category, p_uncategorized=uncategorized)
    if (not isinstance(result.get('items'), list) or type(result.get('total')) is not int or result['total'] < 0):
        raise identity.IdentityError('TRANSACTION_SCOPE_UNAVAILABLE')
    if any(not isinstance(row, dict) or not isinstance(row.get('id'), str) or not row['id'] for row in result['items']):
        raise identity.IdentityError('TRANSACTION_SCOPE_UNAVAILABLE')
    rows = transactions.enrich_transaction_rows(result['items']) if result['items'] else []
    return [_restricted_evidence(row) for row in rows], result['total']


def get_by_id(transaction_id: str, *, actor_id: str):
    result = read(actor_id, p_id=transaction_id)
    if not isinstance(result.get('items'), list) or type(result.get('total')) is not int:
        raise identity.IdentityError('TRANSACTION_SCOPE_UNAVAILABLE')
    if not result['items']:
        return None  # No processing/evaluation/explanation lookup on denied or unknown IDs.
    if (result['total'] != 1 or len(result['items']) != 1
            or not isinstance(result['items'][0], dict) or result['items'][0].get('id') != transaction_id):
        raise identity.IdentityError('TRANSACTION_SCOPE_UNAVAILABLE')
    return _restricted_evidence(transactions.enrich_transaction_rows(result['items'])[0])
