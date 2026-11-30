-- EXPO Phase 9. Forward correction for 20261130220000_auditor_transaction_visibility.sql.
--
-- That migration re-created get_authoritative_analytics from the pre-dataset
-- (legacy) body. On a READY bulk dataset (Payments) the legacy body re-derives
-- every bulk row through all_dataset_evaluations/primary_rule_results instead of
-- the sealed aggregate that get_dashboard_summary uses, so Analytics and the
-- Dashboard would no longer read the same authorized population the same way
-- (and the per-row jsonb rebuild is unbounded at 47k+ rows).
--
-- This restores the dataset-aware implementation from
-- 20261026074357_payments_primary_dataset.sql verbatim, keeping the Phase 3
-- rule that Auditor (assignment-scoped) analytics are unavailable. Legacy
-- dataset 0 still delegates to get_legacy_dataset_analytics. No data changes.
begin;

create or replace function public.get_authoritative_analytics(p_actor uuid,p_period_days integer default 30)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.user_profiles; d public.primary_datasets; actor_team uuid;
    today date; start_day date; bulk bigint; result jsonb;
begin
    -- Phase 3: Auditor analytics would mix organization aggregates with an assignment scope.
    if exists(select 1 from public.user_profiles where id=p_actor and role='AUDITOR') then
        raise exception 'Assignment-scoped analytics unavailable' using errcode='42501';
    end if;
    select * into actor from public.user_profiles where id=p_actor and account_status='ACTIVE';
    if not found then raise exception 'Active account required' using errcode='42501'; end if;
    if p_period_days not in(7,30,90) then raise exception 'Unsupported analytics period' using errcode='22023'; end if;
    select * into d from public.primary_datasets where id=public.primary_dataset_id();
    if d.id=0 then return public.get_legacy_dataset_analytics(p_actor,p_period_days); end if;
    select id into actor_team from public.audit_teams where supervisor_id=p_actor and is_active;
    today:=(clock_timestamp() at time zone 'UTC')::date;
    start_day:=today-(p_period_days-1);
    bulk:=coalesce((d.summary->>'total')::bigint,0);
    with defs(ordinal,rule_key,rule_name) as(values
      (0,'segregation_of_duties','Segregation of Duties'),(1,'approval_limits','Approval Limits'),
      (2,'duplicate_payment','Duplicate Payments'),(3,'invoice_splitting','Invoice Splitting'),(4,'ghost_vendors','Ghost Vendors')),
    manual as materialized(select * from public.application_transactions where primary_rule_mask is null),
    latest_e as materialized(
      select distinct on(e.transaction_id) e.* from public.transaction_evaluations e join manual t on t.id=e.transaction_id
      order by e.transaction_id,e.evaluated_at desc,e.id desc),
    flattened as materialized(
      select e.transaction_id,e.evaluated_at,r->>'rule_key' rule_key,r->>'status' status,
          coalesce(r->'evidence','{}') evidence from latest_e e cross join lateral jsonb_array_elements(e.rule_results)r),
    executed as(select transaction_id,count(*) filter(where status in('PASSED','FAILED')) n from flattened group by transaction_id),
    counts as(select count(*) total,count(*) filter(where coalesce(e.n,0)=5) fully,
       count(*) filter(where coalesce(e.n,0)>0 and e.n<5) partially,
       count(*) filter(where coalesce(e.n,0)=0) unavailable,
       count(*) filter(where coalesce(e.n,0)>0) evaluated from manual t left join executed e on e.transaction_id=t.id),
    rule_counts as(select defs.ordinal,defs.rule_key,defs.rule_name,
       bulk+count(*) filter(where f.status in('PASSED','FAILED')) evaluated,
       count(*) filter(where t.id is not null and(f.status is null or f.status='NOT_EVALUATED')) unavailable
       from defs left join manual t on true left join flattened f on f.transaction_id=t.id and f.rule_key=defs.rule_key
       group by defs.ordinal,defs.rule_key,defs.rule_name),
    exclusion_rows as(
      select f.rule_key,case when jsonb_array_length(coalesce(f.evidence->'missing_fields','[]'))>0
        or jsonb_array_length(coalesce(f.evidence->'missing_any_of','[]'))>0 then 'MISSING_REQUIRED_FIELDS'
        when f.evidence->>'historical_context_available'='false' or f.evidence->>'vendor_registry_available'='false' then 'RULE_CONTEXT_UNAVAILABLE'
        else 'RULE_NOT_EVALUATED' end reason from flattened f where f.status='NOT_EVALUATED'
      union all select defs.rule_key,'EVALUATION_SNAPSHOT_MISSING' from manual t cross join defs
      where not exists(select 1 from latest_e e where e.transaction_id=t.id)),
    exclusions as(select rule_key,reason,count(*) transaction_count from exclusion_rows group by rule_key,reason),
    dates as(select generate_series(start_day,today,interval '1 day')::date bucket_date),
    latest_manual_risk as materialized(
      select distinct on(r.transaction_id,(r.calculated_at at time zone 'UTC')::date)
        r.transaction_id,(r.calculated_at at time zone 'UTC')::date bucket_date,r.risk_score,r.risk_level
      from public.transaction_risk_scores r join manual t on t.id=r.transaction_id
      where r.calculated_at>=start_day::timestamp at time zone 'UTC' and r.calculated_at<(today+1)::timestamp at time zone 'UTC'
      order by r.transaction_id,(r.calculated_at at time zone 'UTC')::date,r.calculated_at desc,r.id desc),
    risk_parts as(
      select bucket_date,sum(risk_score) summed,count(*) n,count(*) filter(where risk_level='HIGH') high,
        count(*) filter(where risk_level='MEDIUM') medium,count(*) filter(where risk_level='LOW') low
      from latest_manual_risk group by bucket_date
      union all select(d.scored_at at time zone 'UTC')::date,coalesce((d.summary->>'risk_sum_scaled')::numeric,0)/100,
        bulk,coalesce((d.summary->>'high')::bigint,0),coalesce((d.summary->>'medium')::bigint,0),coalesce((d.summary->>'low')::bigint,0)
      where d.scored_at>=start_day::timestamp at time zone 'UTC' and d.scored_at<(today+1)::timestamp at time zone 'UTC'),
    risks as(select bucket_date,case when sum(n)=0 then null else round(sum(summed)/sum(n),2) end average,
       sum(high) high,sum(medium) medium,sum(low) low from risk_parts group by bucket_date),
    alerts as(select(a.created_at at time zone 'UTC')::date bucket_date,count(*) n from public.application_alerts a
      left join public.alert_assignments aa on aa.alert_id=a.id
      where a.created_at>=start_day::timestamp at time zone 'UTC' and a.created_at<(today+1)::timestamp at time zone 'UTC'
      and(actor.role='ADMIN' or(actor.role='AUDITOR' and aa.status='ASSIGNED' and aa.assignee_id=p_actor)
       or(actor.role='SUPERVISOR' and actor_team is not null and(aa.alert_id is null or aa.team_id=actor_team))) group by 1),
    closures as(select(c.closed_at at time zone 'UTC')::date bucket_date,
      count(*) filter(where c.resolution_outcome='ISSUE_CONFIRMED') confirmed,
      count(*) filter(where c.resolution_outcome='FALSE_POSITIVE') false_positives
      from public.audit_cases c join public.application_transactions t on t.id=c.transaction_id
      where c.closed_at>=start_day::timestamp at time zone 'UTC' and c.closed_at<(today+1)::timestamp at time zone 'UTC'
      and public.can_access_case(p_actor,c.id) group by 1),
    violation_parts as(
      select(evaluated_at at time zone 'UTC')::date bucket_date,rule_key,count(*) n from flattened
      where status='FAILED' and evaluated_at>=start_day::timestamp at time zone 'UTC' and evaluated_at<(today+1)::timestamp at time zone 'UTC' group by 1,2
      union all select(d.scored_at at time zone 'UTC')::date,defs.rule_key,(d.summary->'failed_by_rule'->>defs.ordinal)::bigint from defs
      where d.scored_at>=start_day::timestamp at time zone 'UTC' and d.scored_at<(today+1)::timestamp at time zone 'UTC'),
    violations as(select bucket_date,rule_key,sum(n) n from violation_parts group by bucket_date,rule_key),
    coverage as(select jsonb_build_object('total_transactions',bulk+c.total,'fully_evaluated',bulk+c.fully,
      'partially_evaluated',c.partially,'not_evaluated',c.unavailable,'evaluated_transactions',bulk+c.evaluated,
      'coverage_percent',case when bulk+c.total=0 then 0 else round(100*(bulk+c.evaluated)::numeric/(bulk+c.total),2) end,
      'by_rule',coalesce((select jsonb_agg(jsonb_build_object('rule_key',r.rule_key,'rule_name',r.rule_name,
        'evaluated_transactions',r.evaluated,'not_evaluated_transactions',r.unavailable,
        'coverage_percent',case when bulk+c.total=0 then 0 else round(100*r.evaluated::numeric/(bulk+c.total),2) end) order by r.rule_key) from rule_counts r),'[]'),
      'exclusions',coalesce((select jsonb_agg(to_jsonb(e) order by rule_key,reason) from exclusions e),'[]')) value from counts c),
    risk_json as(select jsonb_agg(jsonb_build_object('date',dates.bucket_date,'average_risk_score',r.average,
      'high_risk_transactions',coalesce(r.high,0),'medium_risk_transactions',coalesce(r.medium,0),'low_risk_transactions',coalesce(r.low,0),
      'alerts_created',coalesce(a.n,0),'confirmed_issues',coalesce(c.confirmed,0),'false_positives',coalesce(c.false_positives,0)) order by dates.bucket_date) value
      from dates left join risks r using(bucket_date) left join alerts a using(bucket_date) left join closures c using(bucket_date)),
    rule_json as(select jsonb_agg(jsonb_build_object('date',dates.bucket_date,'rule_key',defs.rule_key,'rule_name',defs.rule_name,
      'violations',coalesce(v.n,0)) order by dates.bucket_date,defs.rule_key) value
      from dates cross join defs left join violations v on v.bucket_date=dates.bucket_date and v.rule_key=defs.rule_key)
    select jsonb_build_object('period_days',p_period_days,'period_start',start_day,'period_end',today+1,
      'coverage',coverage.value,'risk_trends',risk_json.value,'rule_violation_trends',rule_json.value)
      into result from coverage cross join risk_json cross join rule_json;
    return result;
end; $$;
revoke all on function public.get_authoritative_analytics(uuid,integer) from public,anon,authenticated;
grant execute on function public.get_authoritative_analytics(uuid,integer) to service_role;
notify pgrst, 'reload schema';
commit;
