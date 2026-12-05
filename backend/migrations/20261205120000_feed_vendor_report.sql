-- Read-only vendor analysis for an uploaded (feed) source. Adds one function;
-- changes no table, row, policy or existing function.
--
-- Authorization and population are identical to read_feed_summary_report:
-- ADMIN or SUPERVISOR with can_review_feed; ADMIN sees the whole source,
-- a SUPERVISOR only the exceptions they may review. Periods select receipt
-- arrival (inclusive start, exclusive end). Results come from the effective
-- (latest-revision) audit results; nothing is inferred for unscored records.
-- Amounts are summed per vendor and currency; currencies are never combined.
create or replace function public.read_feed_vendor_report(p_actor uuid, p_source text,
    p_start timestamptz default null, p_end timestamptz default null)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
 set statement_timeout to '50s'
as $function$
declare actor public.user_profiles; result jsonb;
begin
    select * into actor from public.user_profiles where id=p_actor;
    if not found or actor.role not in ('ADMIN','SUPERVISOR') or not public.can_review_feed(p_actor,p_source) then
        raise exception 'Report access denied' using errcode='42501'; end if;
    if (p_start is null)<>(p_end is null) or (p_start is not null and p_start>=p_end) then
        raise exception 'Invalid report period' using errcode='22023'; end if;

    with population as materialized (
        select t.vendor_id,nullif(btrim(t.canonical->>'vendor_name'),'') as vendor_name,t.amount,t.currency,r.bundle,
            w.status as review_status,
            coalesce(r.bundle @> '{"rule_results":[{"status":"FAILED"}]}'::jsonb,false) as failed
        from public.feed_transactions t
        join public.ingestion_sources s on s.id=t.source_id and s.organization_id=t.organization_id
        left join public.feed_effective_audit_results r on r.transaction_id=t.id
        left join public.feed_exception_reviews w on w.transaction_id=t.id
        where t.source_id=p_source and (p_start is null or (t.received_at>=p_start and t.received_at<p_end))
          and (actor.role='ADMIN' or public.can_review_feed_exception(p_actor,t.id))
    ), vendors as (
        select vendor_id,min(vendor_name) as vendor_name,count(distinct vendor_name) as name_variants,currency,
            count(*) as transactions,
            count(*) filter(where bundle is not null) as completed,
            count(amount) as amounts_recorded,
            round(sum(amount),2)::text as total_amount,
            round(avg(amount),2)::text as average_amount,
            round(min(amount),2)::text as min_amount,
            round(max(amount),2)::text as max_amount,
            count(*) filter(where bundle->>'risk_score' is not null) as scored,
            count(*) filter(where bundle->>'risk_score' is not null and bundle->>'risk_level'='HIGH') as high,
            count(*) filter(where bundle->>'risk_score' is not null and bundle->>'risk_level'='MEDIUM') as medium,
            count(*) filter(where bundle->>'risk_score' is not null and bundle->>'risk_level'='LOW') as low,
            count(*) filter(where bundle is not null and bundle->>'risk_score' is null) as unscored,
            (round(avg((bundle->>'risk_score')::numeric) filter(where bundle->>'risk_score' is not null),2))::text as average_risk_score,
            (round(max((bundle->>'risk_score')::numeric),2))::text as max_risk_score,
            count(*) filter(where bundle->>'ai_score' is not null) as ai_scored,
            count(*) filter(where failed) as flagged,
            count(*) filter(where failed and coalesce(review_status,'OPEN')='OPEN') as open_exceptions,
            count(*) filter(where failed and review_status='IN_REVIEW') as in_review,
            count(*) filter(where failed and review_status='CLOSED') as closed_exceptions,
            round(sum(amount) filter(where failed),2)::text as flagged_amount
        from population group by vendor_id,currency
    ), sample as (
        select * from vendors order by transactions desc,vendor_name nulls last,vendor_id nulls last,currency nulls last limit 200
    )
    select jsonb_build_object(
        'source_id',p_source,'as_of',statement_timestamp(),
        'scope',case when actor.role='ADMIN' then 'SOURCE' else 'SUPERVISOR_REVIEW_QUEUE' end,
        'period_start',p_start,'period_end',p_end,'period_basis','RECEIPT_ARRIVAL_INCLUSIVE_START_EXCLUSIVE_END',
        'transactions',(select count(*) from population),
        'vendor_count',(select count(distinct vendor_id) from population),
        'vendors',coalesce((select jsonb_agg(to_jsonb(v) order by transactions desc,vendor_name nulls last,vendor_id nulls last,currency nulls last) from sample v),'[]'::jsonb),
        'vendors_limit',200,'vendor_group_count',(select count(*) from vendors),
        'vendors_truncated',(select count(*)>200 from vendors),
        -- Uploaded sources record team review decisions only; cases are not linked.
        'case_data_available',false
    ) into result;
    return result;
end;
$function$;

revoke all on function public.read_feed_vendor_report(uuid,text,timestamptz,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.read_feed_vendor_report(uuid,text,timestamptz,timestamptz) to service_role;
