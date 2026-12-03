-- Read-only date range source; existing UTC-day RPC and scheduler remain compatible.
-- Remove only the two original day-shape constraints. Keep immutable reports,
-- authorization, scope checks and all original saved documents intact.
do $period$
declare item record;
begin
    for item in select conname from pg_constraint where conrelid='public.business_reports'::regclass
        and contype='c' and (pg_get_constraintdef(oid) like '%period_end%' or pg_get_constraintdef(oid) like '%date_trunc%')
    loop execute format('alter table public.business_reports drop constraint %I',item.conname); end loop;
end;
$period$;
alter table public.business_reports add constraint business_reports_ordered_period check(period_end>period_start);

create function public.get_business_report_range_source(p_actor uuid,p_start timestamptz,p_end timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.user_profiles; team public.audit_teams; result jsonb;
begin
    select * into actor from public.user_profiles where id=p_actor and account_status='ACTIVE';
    if not found or actor.role not in ('ADMIN','SUPERVISOR') then
        raise exception 'Report access denied' using errcode='42501';
    end if;
    if actor.role='SUPERVISOR' then
        select * into team from public.audit_teams where supervisor_id=p_actor and is_active;
        if not found then raise exception 'Active supervising team required' using errcode='42501'; end if;
    end if;
    if p_start is null or p_end is null or p_end<=p_start then
        raise exception 'Invalid report period' using errcode='22023';
    end if;
    if p_start >= ((date_trunc('day',statement_timestamp() at time zone 'Asia/Riyadh')+interval '1 day') at time zone 'Asia/Riyadh')
       or p_end > ((date_trunc('day',statement_timestamp() at time zone 'Asia/Riyadh')+interval '1 day') at time zone 'Asia/Riyadh') then
        raise exception 'Future report dates are unavailable in Riyadh time' using errcode='22023';
    end if;
    with cohort as not materialized (
        select t.* from public.application_transactions t where actor.role='ADMIN'
        union all
        select t.* from public.application_transactions t join (
            select a.transaction_id from public.application_alerts a
              join public.alert_assignments aa on aa.alert_id=a.id where aa.team_id=team.id
            union
            select c.transaction_id from public.audit_cases c where c.team_id=team.id
        ) authorized on authorized.transaction_id=t.id where actor.role<>'ADMIN'
    ), bounds as (
        select p_start as start_at,p_end as end_at
    ), period_rows as materialized (
        select t.* from cohort t
        where t.transaction_timestamp>=(select start_at from bounds)
          and t.transaction_timestamp<(select end_at from bounds)
    ), tx as (
        select t.id,t.transaction_timestamp as timestamp,t.vendor_name,t.amount,t.currency,
            t.completeness_status as data_quality_status,t.missing_fields,
            e.id as evaluation_id,e.evaluation_version,e.evaluated_at,
            coalesce(e.rule_results,'[]'::jsonb) as rule_results,
            r.id as risk_snapshot_id,r.scoring_version,r.rule_evaluation_version,r.anomaly_model_version,
            r.calculated_at,r.rule_score,r.ai_score,r.risk_score,r.risk_level
        from period_rows t
        left join lateral (select * from public.application_evaluations e where e.transaction_id=t.id
            order by e.evaluated_at desc,e.id desc limit 1) e on true
        left join lateral (select * from public.application_risk_scores r where r.transaction_id=t.id
            order by r.calculated_at desc,r.id desc limit 1) r on true
    ), scoped_alerts as (
        select a.id,a.transaction_id,a.severity,a.status,a.created_at,a.reviewed_at,
            owner.name as assigned_auditor,
            case when a.status='REVIEWED' and decision.action='REVIEWED' then decision.actor_name end as reviewer_name,
            null::text as review_outcome
        from public.alerts a join period_rows t on t.id=a.transaction_id
        left join public.alert_assignments assignment on assignment.alert_id=a.id and assignment.status='ASSIGNED'
        left join public.user_profiles owner on owner.id=assignment.assignee_id
        left join lateral (select r.action,r.actor_name from public.review_records r
            where r.resource_type='ALERT' and r.resource_id=a.id and r.action in ('REVIEWED','REOPENED')
            order by r.created_at desc,r.id desc limit 1) decision on true
        where actor.role='ADMIN' or exists(select 1 from public.alert_assignments aa where aa.alert_id=a.id and aa.team_id=team.id)
    ), scoped_cases as (
        select c.id,c.case_number,c.transaction_id,c.status,c.priority,c.sla_status,c.sla_due_at,
            c.created_at,c.updated_at,c.closed_at,c.resolution_outcome,
            owner.name as assigned_auditor
        from public.audit_cases c join period_rows t on t.id=c.transaction_id
        left join public.user_profiles owner on owner.id=c.assigned_to
        where actor.role='ADMIN' or c.team_id=team.id
    )
    select jsonb_build_object(
        'dataset',public.primary_report_context(),
        'organization_name',(select organization_name from public.organization_settings where singleton),
        'prepared_by',jsonb_build_object('id',actor.id,'name',actor.name,'role',actor.role),
        'scope',case when actor.role='ADMIN' then 'ORGANIZATION' else 'TEAM' end,
        'team_id',team.id,'team_name',team.name,'as_of',statement_timestamp(),
        'period_start',b.start_at,'period_end',b.end_at,
        'undated_in_scope',(select count(*) from cohort where transaction_timestamp is null),
        'transactions',coalesce((select jsonb_agg(to_jsonb(tx) order by tx.timestamp,tx.id) from tx),'[]'::jsonb),
        'alerts',coalesce((select jsonb_agg(to_jsonb(a) order by a.id) from scoped_alerts a),'[]'::jsonb),
        'cases',coalesce((select jsonb_agg(to_jsonb(c) order by c.id) from scoped_cases c),'[]'::jsonb)
    ) into result from bounds b;
    if result->>'organization_name' is null then raise exception 'Organization settings unavailable'; end if;
    if result->>'period_start' is null then raise exception 'No dated transactions in scope' using errcode='22023'; end if;
    return result;
end; $$;


revoke all on function public.get_business_report_range_source(uuid,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.get_business_report_range_source(uuid,timestamptz,timestamptz) to service_role;
notify pgrst,'reload schema';
