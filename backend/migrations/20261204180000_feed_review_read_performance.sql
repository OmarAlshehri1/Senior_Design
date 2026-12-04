-- Uploaded-data read performance and risk overview. Function-level only:
-- no table, row, score, alert, review or audit-history change.
--
-- 1. read_feed_exceptions: same output and authorization. The per-row call to
--    can_review_feed_exception() (which re-read the effective-result view once per
--    source row, ~8.4 s for 9,583 rows and an HTTP 503 at the API) is replaced by
--    one set-based scope with the identical predicates.
-- 2. read_feed_summary_report: adds a 'risk' object (scored, high, medium, low,
--    unscored, ai_scored, average_risk_score) computed from the same authorized
--    population and the saved effective results. Every existing key is unchanged.

CREATE OR REPLACE FUNCTION public.read_feed_exceptions(p_actor uuid, p_source text, p_page integer DEFAULT 1, p_page_size integer DEFAULT 25, p_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb; total bigint; actor public.user_profiles;
begin
    if not public.can_review_feed(p_actor,p_source) then raise exception 'Denied' using errcode='42501'; end if;
    if p_page is null or p_page not between 1 and 1000000 or p_page_size is null or p_page_size not between 1 and 100 then
        raise exception 'Invalid pagination' using errcode='22023'; end if;
    select * into actor from public.user_profiles where id=p_actor;
    -- Set-based equivalent of public.can_review_feed_exception(p_actor,t.id) for each row of p_source.
    -- can_review_feed(p_actor,p_source) is already required above; the other predicates are inlined unchanged,
    -- so the effective result view is read once instead of once per row.
    with scope as materialized (
      select t.id from public.feed_transactions t
      join public.ingestion_sources s on s.id=t.source_id and s.organization_id=t.organization_id
      join public.feed_effective_audit_results r on r.transaction_id=t.id
      left join public.feed_exception_reviews w on w.transaction_id=t.id
      where t.source_id=p_source and (p_id is null or t.id=p_id) and actor.id is not null
      and r.bundle @> '{"rule_results":[{"status":"FAILED"}]}'::jsonb
      and (actor.role='ADMIN'
        or (w.team_id is null and actor.role='SUPERVISOR')
        or exists(select 1 from public.audit_teams team where team.id=w.team_id and team.is_active and (
          (actor.role='SUPERVISOR' and team.supervisor_id=actor.id)
          or (actor.role='AUDITOR' and exists(select 1 from public.audit_team_memberships m
            where m.team_id=team.id and m.user_id=actor.id)))))
    )
    select (select count(*) from scope),coalesce(jsonb_agg(x.doc order by x.received_at desc,x.id desc),'[]'::jsonb) into total,result from (
      select t.id,t.received_at,
        ((public.read_review_feed(p_actor,p_source,1,1,t.id)->'items'->0) || jsonb_build_object(
          'verified_approval_limit',r.bundle->>'verified_approval_limit',
          'review',jsonb_build_object('team_id',w.team_id,'status',coalesce(w.status,'OPEN'),
            'resolution',w.resolution,'version',coalesce(w.version,0)),
          'evidence',case when p_id is null then null else (
            select coalesce(jsonb_agg(jsonb_build_object('rule_key',v->>'rule_key','status',v->>'status',
              'metrics',(select coalesce(jsonb_object_agg(e.key,e.value),'{}'::jsonb)
                from jsonb_each(case when jsonb_typeof(v->'evidence')='object' then v->'evidence' else '{}'::jsonb end) e where e.key in (
                  'gate_reasons','missing_fields','historical_context_available','historical_transaction_count',
                  'window_total_amount','window_hours','vendor_registry_available','vendor_registered','vendor_active',
                  'approval_limit','current_payment_below_limit','calculation_basis','matching_transaction_count',
                  'same_actor','amount_exceeds_limit','excess_amount')))
              order by n),'[]'::jsonb)
            from jsonb_array_elements(r.bundle->'rule_results') with ordinality a(v,n)
          ) end,
          'event_count',(select count(*) from public.feed_exception_events e where e.transaction_id=t.id),
          'events',case when p_id is null then null else (
            select coalesce(jsonb_agg(to_jsonb(h) order by h.version desc),'[]'::jsonb) from (
              select e.version,e.actor_name,e.actor_role,e.action,e.note,e.team_id,e.status,e.resolution,e.created_at
              from public.feed_exception_events e where e.transaction_id=t.id order by e.version desc limit 100
            ) h
          ) end)) doc
      from scope
      join public.feed_transactions t on t.id=scope.id
      join public.feed_effective_audit_results r on r.transaction_id=t.id
      left join public.feed_exception_reviews w on w.transaction_id=t.id
      order by t.received_at desc,t.id desc limit p_page_size offset ((p_page::bigint-1)*p_page_size)
    ) x;
    return jsonb_build_object('items',result,'total',total,'page',p_page,'page_size',p_page_size);
end;
$function$;

CREATE OR REPLACE FUNCTION public.read_feed_summary_report(p_actor uuid, p_source text, p_start timestamp with time zone DEFAULT NULL::timestamp with time zone, p_end timestamp with time zone DEFAULT NULL::timestamp with time zone, p_team uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '50s'
AS $function$
declare actor public.user_profiles; result jsonb;
begin
    select * into actor from public.user_profiles where id=p_actor;
    if not found or actor.role not in ('ADMIN','SUPERVISOR') or not public.can_review_feed(p_actor,p_source) then
        raise exception 'Report access denied' using errcode='42501'; end if;
    if (p_start is null)<>(p_end is null) or (p_start is not null and p_start>=p_end) then
        raise exception 'Invalid report period' using errcode='22023'; end if;
    if p_team is not null and not exists(select 1 from public.feed_review_teams g
        join public.audit_teams team on team.id=g.team_id where g.source_id=p_source and team.id=p_team
        and team.is_active and (actor.role='ADMIN' or team.supervisor_id=p_actor)) then
        raise exception 'Team not eligible' using errcode='42501'; end if;

    with population as materialized (
        select t.id,t.record_id,t.received_at,t.amount,t.currency,nullif(btrim(t.canonical->>'category'),'') as category,j.status as job_status,r.bundle,r.evaluated_at,
            w.team_id,w.status as review_status,w.resolution,w.version,
            coalesce(r.bundle @> '{"rule_results":[{"status":"FAILED"}]}'::jsonb,false) as failed
        from public.feed_transactions t
        join public.ingestion_sources s on s.id=t.source_id and s.organization_id=t.organization_id
        left join public.feed_audit_jobs j on j.transaction_id=t.id
        left join public.feed_effective_audit_results r on r.transaction_id=t.id
        left join public.feed_exception_reviews w on w.transaction_id=t.id
        where t.source_id=p_source and (p_start is null or (t.received_at>=p_start and t.received_at<p_end))
          and ((actor.role='ADMIN' and p_team is null) or public.can_review_feed_exception(p_actor,t.id))
          and (p_team is null or w.team_id=p_team)
    ), currency_totals as (
        select currency,count(*) as transactions,count(amount) as amounts_recorded,
            sum(amount)::text as recorded_amount,sum(amount) filter(where failed)::text as failed_recorded_amount
        from population group by currency
    ), department_totals as (
        select coalesce(category,'Uncategorized') as category,currency,count(*) as transactions,
            count(*) filter(where bundle is not null) as completed,
            count(*) filter(where failed) as failed_transactions,count(amount) as amounts_recorded,
            sum(amount)::text as recorded_amount,sum(amount) filter(where failed)::text as failed_recorded_amount
        from population group by coalesce(category,'Uncategorized'),currency
    ), department_sample as (
        select * from department_totals order by transactions desc,category,currency nulls last limit 100
    ), keys(rule_key) as (values ('segregation_of_duties'),('approval_limits'),('duplicate_payment'),('invoice_splitting'),('ghost_vendors')),
    slots as (
        select k.rule_key,(select v->>'status' from jsonb_array_elements(p.bundle->'rule_results') v
            where v->>'rule_key'=k.rule_key limit 1) as status
        from population p cross join keys k where p.bundle is not null
    ), rule_totals as (
        select k.rule_key,count(*) filter(where s.status='PASSED') as passed,
            count(*) filter(where s.status='FAILED') as failed,
            count(*) filter(where s.status='NOT_EVALUATED') as not_evaluated,
            count(*) filter(where s.rule_key is not null and (s.status is null or s.status not in ('PASSED','FAILED','NOT_EVALUATED'))) as missing_or_unknown
        from keys k left join slots s on s.rule_key=k.rule_key group by k.rule_key
    ), sample as (
        select id,record_id,category,received_at,amount::text as amount,currency,job_status,
            failed,team_id,review_status,resolution,version
        from population order by received_at desc,id desc limit 100
    )
    select jsonb_build_object(
        'source_id',p_source,'team_id',p_team,'as_of',statement_timestamp(),
        'scope',case when actor.role='ADMIN' and p_team is null then 'SOURCE'
            when p_team is not null then 'TEAM_EXCEPTIONS' else 'SUPERVISOR_REVIEW_QUEUE' end,
        'period_start',p_start,'period_end',p_end,'period_basis','RECEIPT_ARRIVAL_INCLUSIVE_START_EXCLUSIVE_END',
        'counts',(select jsonb_build_object('transactions',count(*),'completed',count(*) filter(where bundle is not null),
            'pending',count(*) filter(where bundle is null and job_status in ('PENDING','AUDITING')),
            'blocked',count(*) filter(where bundle is null and job_status='BLOCKED'),
            'other_unprocessed',count(*) filter(where bundle is null and (job_status is null or job_status not in ('PENDING','AUDITING','BLOCKED'))),
            'failed_transactions',count(*) filter(where failed),
            'open_exceptions',count(*) filter(where failed and coalesce(review_status,'OPEN')='OPEN'),
            'in_review',count(*) filter(where failed and review_status='IN_REVIEW'),
            'closed_exceptions',count(*) filter(where failed and review_status='CLOSED'),
            'combined_risk_scored',count(*) filter(where bundle->>'risk_score' is not null),
            'combined_risk_unscored',count(*) filter(where bundle is not null and bundle->>'risk_score' is null)) from population),
        'currencies',coalesce((select jsonb_agg(to_jsonb(c) order by currency nulls last) from currency_totals c),'[]'::jsonb),
        'departments',coalesce((select jsonb_agg(to_jsonb(d) order by transactions desc,category,currency nulls last) from department_sample d),'[]'::jsonb),
        'departments_limit',100,'departments_group_count',(select count(*) from department_totals),
        'departments_truncated',(select count(*)>100 from department_totals),
        'rules',(select jsonb_agg(to_jsonb(k) order by rule_key) from rule_totals k),
        'clocks',coalesce((select jsonb_agg(to_jsonb(c) order by time_basis) from (
            select coalesce(bundle->>'time_basis','UNAVAILABLE') as time_basis,count(*) as transactions
            from population group by coalesce(bundle->>'time_basis','UNAVAILABLE')) c),'[]'::jsonb),
        'risk',(select jsonb_build_object(
            'scored',count(*) filter(where bundle->>'risk_score' is not null),
            'high',count(*) filter(where bundle->>'risk_score' is not null and bundle->>'risk_level'='HIGH'),
            'medium',count(*) filter(where bundle->>'risk_score' is not null and bundle->>'risk_level'='MEDIUM'),
            'low',count(*) filter(where bundle->>'risk_score' is not null and bundle->>'risk_level'='LOW'),
            'unscored',count(*) filter(where bundle is not null and bundle->>'risk_score' is null),
            'ai_scored',count(*) filter(where bundle->>'ai_score' is not null),
            'average_risk_score',(round(avg((bundle->>'risk_score')::numeric) filter(where bundle->>'risk_score' is not null),2))::text)
            from population),
        'schedule',coalesce((select jsonb_agg(to_jsonb(s) order by received_at desc,id desc) from sample s),'[]'::jsonb),
        'schedule_limit',100,'schedule_truncated',(select count(*)>100 from population)
    ) into result;
    return result;
end;
$function$;

revoke all on function public.read_feed_exceptions(uuid,text,integer,integer,uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_feed_exceptions(uuid,text,integer,integer,uuid) to service_role;
revoke all on function public.read_feed_summary_report(uuid,text,timestamptz,timestamptz,uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_feed_summary_report(uuid,text,timestamptz,timestamptz,uuid) to service_role;
