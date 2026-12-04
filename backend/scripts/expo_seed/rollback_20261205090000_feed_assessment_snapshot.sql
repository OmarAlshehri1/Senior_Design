-- Rollback for migration 20261205090000: restores the exact pre-migration
-- definition of public.feed_assessment_snapshot (captured from production
-- 2026-12-04, md5 of pg_get_functiondef db1289194cc4b172d613742f62f7462e).
CREATE OR REPLACE FUNCTION public.feed_assessment_snapshot(p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare request public.feed_assessment_requests; t public.feed_transactions;
    config jsonb; config_ref text; history jsonb; pinned jsonb; point timestamptz;
    simulated boolean; policies jsonb; authority numeric; n integer; total numeric;
begin
    select * into request from public.feed_assessment_requests where id=p_request;
    if not found then raise exception 'Assessment request missing'; end if;
    select * into t from public.feed_transactions where id=request.transaction_id;
    select c.configuration,r.configuration_reference into config,config_ref
        from public.feed_audit_contexts c left join public.feed_audit_context_configuration_refs r using(source_id,version)
        where c.source_id=request.source_id and c.version=request.context_version;
    if config is null then raise exception 'Assessment context missing'; end if;
    if config ? 'approval_policies' and jsonb_typeof(config->'approval_policies') is distinct from 'array' then
        raise exception 'Assessment approval policies must be an array'; end if;
    simulated:=coalesce(config->>'time_basis','BUSINESS_EVENT_TIME')='SIMULATED_ARRIVAL_TIME';
    point:=case when simulated then t.received_at else t.transaction_timestamp end;
    select (to_jsonb(h)-'split_count'-'split_total')||jsonb_build_object(
        'arrival_cutoff',t.received_at,'arrival_cutoff_receipt',t.receipt_id,
        'invoice_splitting_context',jsonb_build_object('historical_transaction_count',h.split_count,
            'window_total_amount',h.split_total::text)) into history
        from public.feed_history_counts(t.id,simulated,point) h;
    if config->>'invoice_splitting_mode'='SUBTHRESHOLD_PAYMENTS' then
        select jsonb_agg(p) into policies from jsonb_array_elements(config->'approval_policies') p
            where (case when coalesce((config->>'actor_case_insensitive')::boolean,false)
                then lower(p->>'approver_id')=lower(t.canonical->>'approved_by')
                else p->>'approver_id'=t.canonical->>'approved_by' end)
              and p->>'currency'=t.currency and (p->>'valid_from')::timestamptz<=point
              and (p->>'valid_to' is null or point<(p->>'valid_to')::timestamptz);
        if jsonb_array_length(policies)=1 then
            authority:=(policies->0->>'limit')::numeric;
            if authority>0 then
                select count(*),coalesce(sum(p.amount),0) into n,total from public.feed_transactions p
                    where p.source_id=t.source_id and p.organization_id=t.organization_id
                      and (p.received_at,p.receipt_id)<(t.received_at,t.receipt_id)
                      and p.vendor_id=t.vendor_id and p.currency=t.currency
                      and p.identity_context->>'vendor_namespace'=t.identity_context->>'vendor_namespace'
                      and p.amount>0 and p.amount<authority
                      and (case when simulated then p.received_at else p.transaction_timestamp end)
                        between point-interval '24 hours' and point;
                history:=history||jsonb_build_object('subthreshold_invoice_splitting_context',jsonb_build_object(
                    'historical_transaction_count',n,'window_total_amount',
                    (total+case when t.amount>0 and t.amount<authority then t.amount else 0 end)::text,
                    'approval_limit',authority::text,'calculation_basis','SUBTHRESHOLD_CURRENT_APPROVAL_LIMIT'));
            end if;
        end if;
    end if;
    pinned:=jsonb_build_object('configuration_reference',config_ref,'history',history,
        'context_version',request.context_version,'time_basis',case when simulated then 'SIMULATED_ARRIVAL_TIME' else 'BUSINESS_EVENT_TIME' end,
        'evaluation_time',point);
    if config_ref is null then pinned:=(pinned-'configuration_reference')||jsonb_build_object('configuration',config); end if;
    if config->'simulation_splitting' is not null and config->'simulation_splitting'<>'null'::jsonb then
        pinned:=pinned||jsonb_build_object('simulation_name_window',public.simulated_name_window(t.id,config)); end if;
    if config->'vendor_registry'->>'registry_version' is not null then
        pinned:=pinned||jsonb_build_object('vendor_registry_membership',
            public.feed_registry_membership(t.source_id,config,t.vendor_id)); end if;
    return pinned;
end;
$function$;
revoke all on function public.feed_assessment_snapshot(uuid) from public,anon,authenticated,service_role;
