-- EXPO Phase 3. Apply before the matching API release; no data backfill or dataset switch.
begin;

-- Read current grants, never team membership or historical grants alone.
create function public.auditor_transaction_ids(p_actor uuid)
returns table(transaction_id text) language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from public.user_profiles where id=p_actor and role='AUDITOR' and account_status='ACTIVE') then
    raise exception 'Active Auditor required' using errcode='42501';
  end if;
  return query
    select a.transaction_id from public.alert_assignments aa join public.alerts a on a.id=aa.alert_id
      where aa.status='ASSIGNED' and aa.assignee_id=p_actor
    union
    select c.transaction_id from public.audit_cases c
      left join lateral (select h.assignee_id,h.actor_role,h.created_at from public.case_assignment_history h
        where h.case_id=c.id order by h.created_at desc,h.id desc limit 1) latest on true
      where c.assigned_to=p_actor and (c.source_type='ALERT' or (
        c.source_type='TRANSACTION' and latest.assignee_id=c.assigned_to and latest.actor_role in ('ADMIN','SUPERVISOR')
        and not exists(select 1 from public.case_assignment_history h where h.case_id=c.id
          and h.created_at=latest.created_at and (h.assignee_id<>c.assigned_to or h.actor_role not in ('ADMIN','SUPERVISOR')))));
end; $$;

create function public.auditor_transaction_rows(p_actor uuid,p_detail boolean default false,p_primary boolean default true)
returns setof public.transactions language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from public.user_profiles where id=p_actor and role='AUDITOR' and account_status='ACTIVE') then
    raise exception 'Active Auditor required' using errcode='42501';
  end if;
  if p_primary then
    if p_detail then
      return query select t.* from public.auditor_transaction_ids(p_actor) g join public.transactions t on t.id=g.transaction_id
        join public.application_transaction_details d on d.id=t.id;
    else
      return query select t.* from public.auditor_transaction_ids(p_actor) g join public.transactions t on t.id=g.transaction_id
        join public.application_transactions d on d.id=t.id;
    end if;
  else
    return query select t.* from public.auditor_transaction_ids(p_actor) g join public.transactions t on t.id=g.transaction_id;
  end if;
end; $$;

create function public.read_auditor_transactions(p_actor uuid,p_primary boolean default true,p_id text default null,
 p_page integer default 1,p_page_size integer default 25,p_search text default null,p_sort text default 'newest',
 p_risk text default null,p_rule_status text default null,p_category text default null,p_uncategorized boolean default false,
 p_options boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; supported boolean; term text; ordering text;
begin
  if p_page is null or p_page<1 or p_page_size is null or p_page_size not between 1 and 100
    or p_sort is null or p_sort not in ('newest','oldest','highest-amount','lowest-amount','highest-risk','lowest-risk')
    or (p_risk is not null and p_risk not in ('low','medium','high'))
    or (p_rule_status is not null and p_rule_status not in ('passed','review'))
    or (p_category is not null and p_uncategorized) then raise exception 'Invalid transaction query' using errcode='22023'; end if;
  select p_primary and not exists(select 1 from public.auditor_transaction_rows(p_actor,false,p_primary) where primary_rule_mask is null) into supported;
  if p_options then
    with categories as (select distinct category from public.auditor_transaction_rows(p_actor,false,p_primary)
      where category is not null and btrim(category)<>'' order by category limit 61)
    select jsonb_build_object('risk_levels',case when supported then '["low","medium","high"]'::jsonb else '[]'::jsonb end,
      'rule_statuses',case when supported then '["passed","review"]'::jsonb else '[]'::jsonb end,
      'sorts',case when supported then '["newest","oldest","highest-amount","lowest-amount","highest-risk","lowest-risk"]'::jsonb
        else '["newest","oldest","highest-amount","lowest-amount"]'::jsonb end,
      'categories',coalesce((select jsonb_agg(category order by category) from (select category from categories order by category limit 60) c),'[]'::jsonb),
      'categories_truncated',(select count(*)>60 from categories)) into result;
    return result;
  end if;
  if not supported and (p_risk is not null or p_rule_status is not null or p_sort in ('highest-risk','lowest-risk')) then
    raise exception 'Transaction risk filtering unavailable' using errcode='22023';
  end if;
  term:=nullif(btrim(regexp_replace(translate(coalesce(p_search,''),'*%,()','     '),'\s+',' ','g')),'');
  ordering:=case p_sort when 'oldest' then 'transaction_timestamp asc nulls last,id asc'
    when 'highest-amount' then 'amount desc nulls last,id asc' when 'lowest-amount' then 'amount asc nulls last,id asc'
    when 'highest-risk' then 'primary_risk_scaled desc nulls last,transaction_timestamp desc nulls last,id asc'
    when 'lowest-risk' then 'primary_risk_scaled asc nulls last,transaction_timestamp desc nulls last,id asc'
    else 'transaction_timestamp desc nulls last,id asc' end;
  -- Only the fixed order clause is interpolated. Actor, search and filters remain bound.
  execute format($query$
    with population as materialized (select * from public.auditor_transaction_rows($1,$3 is not null,$2)),
    filtered as materialized (select t.* from population t where ($3 is null or t.id=$3)
      and ($4 is null or strpos(lower(t.id),lower($4))>0 or strpos(lower(coalesce(t.vendor_name,'')),lower($4))>0 or strpos(lower(coalesce(t.category,'')),lower($4))>0)
      and ($5 is null or case $5 when 'low' then primary_risk_scaled<5000 when 'medium' then primary_risk_scaled>=5000 and primary_risk_scaled<7500 else primary_risk_scaled>=7500 end)
      and ($6 is null or case $6 when 'passed' then primary_rule_mask=0 else primary_rule_mask>0 end)
      and ($7 is null or category=$7) and (not $8 or coalesce(category,'')='')),
    page_rows as (select t.*,row_number() over(order by %s) ordinal from filtered t order by %s limit $9 offset $10)
    select jsonb_build_object('items',coalesce((select jsonb_agg((case when $2 then to_jsonb(t)-'ordinal'||jsonb_build_object(
      'dataset_label',d.label,'dataset_source_schema',d.source_schema,'dataset_active',t.dataset_id=public.primary_dataset_id())
      else to_jsonb(t)-'ordinal'-'dataset_id' end) order by t.ordinal)
      from page_rows t left join public.primary_datasets d on d.id=t.dataset_id),'[]'::jsonb),'total',(select count(*) from filtered))
  $query$,ordering,ordering) into result using p_actor,p_primary,p_id,term,p_risk,p_rule_status,p_category,p_uncategorized,p_page_size,(p_page::bigint-1)*p_page_size;
  return result;
end; $$;

-- Database-side direct-ID checks precede review history, processing, and evidence reads.
create function public.can_read_application_transaction(p_actor uuid,p_id text)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare actor public.user_profiles;
begin
  select * into actor from public.user_profiles where id=p_actor and account_status='ACTIVE';
  if not found or actor.role not in ('ADMIN','SUPERVISOR','AUDITOR') then return false; end if;
  if actor.role in ('ADMIN','SUPERVISOR') then return exists(select 1 from public.transactions where id=p_id); end if;
  return exists(select 1 from public.auditor_transaction_rows(p_actor,true,true) where id=p_id);
end; $$;

create function public.scoped_vendor_transactions(p_actor uuid,p_vendor text,p_name text)
returns setof public.transactions language plpgsql stable security definer set search_path='' as $$
declare actor public.user_profiles;
begin
  select * into actor from public.user_profiles where id=p_actor and account_status='ACTIVE';
  if not found or actor.role not in ('ADMIN','SUPERVISOR','AUDITOR') then raise exception 'Active account required' using errcode='42501'; end if;
  if actor.role='AUDITOR' then
    return query select t.* from public.auditor_transaction_rows(p_actor) t where
      (p_vendor is not null and t.vendor_id=p_vendor) or (p_vendor is null and lower(btrim(t.vendor_name))=lower(btrim(p_name)));
  else return query select * from public.primary_vendor_transactions(p_vendor,p_name); end if;
end; $$;

create function public.auditor_dashboard(p_actor uuid,p_categories boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  with population as materialized (select * from public.auditor_transaction_rows(p_actor)),
  latest as (select distinct on(r.transaction_id) r.transaction_id,r.risk_score,r.risk_level from public.transaction_risk_scores r
    join population t on t.id=r.transaction_id order by r.transaction_id,r.calculated_at desc,r.id desc),
  scored as (select t.*,case when t.primary_rule_mask is not null then t.primary_risk_scaled::numeric/100 else r.risk_score end score,
    case when t.primary_rule_mask is not null then case when t.primary_risk_scaled>=7500 then 'HIGH' when t.primary_risk_scaled>=5000 then 'MEDIUM' when t.primary_risk_scaled is not null then 'LOW' end else r.risk_level end level
    from population t left join latest r on r.transaction_id=t.id),
  categories as (select nullif(category,'') category,count(*) transactions,count(*) filter(where level='HIGH') high_risk_transactions from scored group by nullif(category,''))
  select case when p_categories then jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(c) order by c.transactions desc,c.category nulls last) from categories c),'[]'::jsonb),
    'total_transactions',(select count(*) from scored),'scope','ASSIGNED','generated_at',statement_timestamp())
  else (select jsonb_build_object('total_transactions',count(*),'transactions_evaluated',count(score),'high_risk_transactions',count(*) filter(where level='HIGH'),
    'medium_risk_transactions',count(*) filter(where level='MEDIUM'),'low_risk_transactions',count(*) filter(where level='LOW'),
    'average_risk_score',coalesce(round(avg(score),2),0),'active_alerts',(select count(*) from public.application_alerts a
      join public.alert_assignments aa on aa.alert_id=a.id where a.status='ACTIVE' and aa.status='ASSIGNED' and aa.assignee_id=p_actor),
    'generated_at',statement_timestamp()) from scored) end into result;
  return result;
end; $$;

create or replace function public.list_vendor_monitoring(p_actor uuid,p_page integer default 1,p_page_size integer default 25,p_status text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare profile public.user_profiles; items jsonb; total bigint;
begin
    select * into profile from public.user_profiles where id=p_actor and account_status='ACTIVE';
    if not found or profile.role not in ('AUDITOR','SUPERVISOR','ADMIN') then raise exception 'Active account required' using errcode='42501'; end if;
    if p_page<1 or p_page_size<1 or p_page_size>100 or (p_status is not null and p_status not in ('NORMAL','WATCHLISTED','BLOCKED')) then raise exception 'Invalid vendor query' using errcode='22023'; end if;
    select count(*) into total from public.application_vendors v where p_status is null or v.monitoring_status=p_status;
    select coalesce(jsonb_agg(x.item order by x.vendor_name),'[]'::jsonb) into items from (
        select v.vendor_name, jsonb_build_object('id',coalesce(v.vendor_id,v.id::text),'vendorId',v.vendor_id,'name',v.vendor_name,'monitoringStatus',v.monitoring_status,
          'riskLevel',case when profile.role='AUDITOR' then r.risk_level else coalesce(r.risk_level,'LOW') end,'averageRiskScore',r.average_score,'transactionCount',coalesce(t.tx_count,0),
          'totalTransactionValue',coalesce(t.tx_total,0),'activeAlerts',coalesce(a.alert_count,0),'openCases',coalesce(c.case_count,0),
          'ruleViolations',coalesce(r.violation_count,0)) as item
        from (select * from public.application_vendors v where p_status is null or v.monitoring_status=p_status
          order by v.vendor_name,v.id limit p_page_size offset ((p_page-1)*p_page_size)) v
        left join lateral (select count(*) tx_count,coalesce(sum(amount),0) tx_total from public.scoped_vendor_transactions(p_actor,v.vendor_id,v.vendor_name) tx where (v.vendor_id is not null and tx.vendor_id=v.vendor_id) or (v.vendor_id is null and lower(btrim(tx.vendor_name))=lower(btrim(v.vendor_name))) ) t on true
        left join lateral (select count(*) alert_count from public.alerts al join public.scoped_vendor_transactions(p_actor,v.vendor_id,v.vendor_name) tx on tx.id=al.transaction_id where al.status='ACTIVE' and (profile.role='ADMIN' or public.can_access_team_alert(p_actor,al.id)) and ((v.vendor_id is not null and tx.vendor_id=v.vendor_id) or (v.vendor_id is null and lower(btrim(tx.vendor_name))=lower(btrim(v.vendor_name))))) a on true
        left join lateral (select count(*) case_count from public.audit_cases ca join public.scoped_vendor_transactions(p_actor,v.vendor_id,v.vendor_name) tx on tx.id=ca.transaction_id where ca.status not in ('CLOSED','RESOLVED') and public.can_access_case(p_actor,ca.id) and ((v.vendor_id is not null and tx.vendor_id=v.vendor_id) or (v.vendor_id is null and lower(btrim(tx.vendor_name))=lower(btrim(v.vendor_name))))) c on true
        left join lateral (select avg(latest.risk_score)::numeric(5,2) average_score,(array_agg(latest.risk_level order by latest.calculated_at desc))[1] risk_level,count(*) filter(where latest.risk_level in ('HIGH','MEDIUM')) violation_count from public.scoped_vendor_transactions(p_actor,v.vendor_id,v.vendor_name) tx join lateral (select rs.risk_score,rs.risk_level,rs.calculated_at from public.application_risk_scores rs where rs.transaction_id=tx.id order by rs.calculated_at desc,rs.id desc limit 1) latest on true where ((v.vendor_id is not null and tx.vendor_id=v.vendor_id) or (v.vendor_id is null and lower(btrim(tx.vendor_name))=lower(btrim(v.vendor_name))))) r on true
        order by v.vendor_name,v.id
    ) x;
    return jsonb_build_object('items',items,'total',total,'page',p_page,'page_size',p_page_size);
end;
$$;

create or replace function public.search_vendor_monitoring(p_actor uuid,p_page integer default 1,p_page_size integer default 25,
    p_status text default null,p_search text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare profile public.user_profiles; items jsonb; total bigint; term text:=nullif(lower(btrim(coalesce(p_search,''))),'');
begin
    select * into profile from public.user_profiles where id=p_actor and account_status='ACTIVE';
    if not found or profile.role not in ('AUDITOR','SUPERVISOR','ADMIN') then raise exception 'Active account required' using errcode='42501'; end if;
    if p_page<1 or p_page_size<1 or p_page_size>100 or length(coalesce(p_search,''))>100
        or (p_status is not null and p_status not in ('NORMAL','WATCHLISTED','BLOCKED')) then raise exception 'Invalid vendor query' using errcode='22023'; end if;
    select count(*) into total from public.application_vendors v where (p_status is null or v.monitoring_status=p_status)
        and (term is null or strpos(lower(v.vendor_name),term)>0 or strpos(lower(coalesce(v.vendor_id,'')),term)>0);
    select coalesce(jsonb_agg(x.item order by x.vendor_name),'[]'::jsonb) into items from (
        select v.vendor_name, jsonb_build_object('id',coalesce(v.vendor_id,v.id::text),'vendorId',v.vendor_id,'name',v.vendor_name,'monitoringStatus',v.monitoring_status,
          'riskLevel',case when profile.role='AUDITOR' then r.risk_level else coalesce(r.risk_level,'LOW') end,'averageRiskScore',r.average_score,'transactionCount',coalesce(t.tx_count,0),
          'totalTransactionValue',coalesce(t.tx_total,0),'activeAlerts',coalesce(a.alert_count,0),'openCases',coalesce(c.case_count,0),
          'ruleViolations',coalesce(r.violation_count,0)) as item
        from (select * from public.application_vendors v where (p_status is null or v.monitoring_status=p_status)
            and (term is null or strpos(lower(v.vendor_name),term)>0 or strpos(lower(coalesce(v.vendor_id,'')),term)>0)
          order by v.vendor_name,v.id limit p_page_size offset ((p_page-1)*p_page_size)) v
        left join lateral (select count(*) tx_count,coalesce(sum(amount),0) tx_total from public.scoped_vendor_transactions(p_actor,v.vendor_id,v.vendor_name) tx where (v.vendor_id is not null and tx.vendor_id=v.vendor_id) or (v.vendor_id is null and lower(btrim(tx.vendor_name))=lower(btrim(v.vendor_name))) ) t on true
        left join lateral (select count(*) alert_count from public.alerts al join public.scoped_vendor_transactions(p_actor,v.vendor_id,v.vendor_name) tx on tx.id=al.transaction_id where al.status='ACTIVE' and (profile.role='ADMIN' or public.can_access_team_alert(p_actor,al.id)) and ((v.vendor_id is not null and tx.vendor_id=v.vendor_id) or (v.vendor_id is null and lower(btrim(tx.vendor_name))=lower(btrim(v.vendor_name))))) a on true
        left join lateral (select count(*) case_count from public.audit_cases ca join public.scoped_vendor_transactions(p_actor,v.vendor_id,v.vendor_name) tx on tx.id=ca.transaction_id where ca.status not in ('CLOSED','RESOLVED') and public.can_access_case(p_actor,ca.id) and ((v.vendor_id is not null and tx.vendor_id=v.vendor_id) or (v.vendor_id is null and lower(btrim(tx.vendor_name))=lower(btrim(v.vendor_name))))) c on true
        left join lateral (select avg(latest.risk_score)::numeric(5,2) average_score,(array_agg(latest.risk_level order by latest.calculated_at desc))[1] risk_level,count(*) filter(where latest.risk_level in ('HIGH','MEDIUM')) violation_count from public.scoped_vendor_transactions(p_actor,v.vendor_id,v.vendor_name) tx join lateral (select rs.risk_score,rs.risk_level,rs.calculated_at from public.application_risk_scores rs where rs.transaction_id=tx.id order by rs.calculated_at desc,rs.id desc limit 1) latest on true where ((v.vendor_id is not null and tx.vendor_id=v.vendor_id) or (v.vendor_id is null and lower(btrim(tx.vendor_name))=lower(btrim(v.vendor_name))))) r on true
        order by v.vendor_name,v.id
    ) x;
    return jsonb_build_object('items',items,'total',total,'page',p_page,'page_size',p_page_size);
end;
$$;

create or replace function public.get_vendor_monitoring_bundle(p_actor uuid,p_vendor text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare profile public.user_profiles; v public.approved_vendors; txs jsonb; history jsonb; requests jsonb; risk_history jsonb;
begin
    select * into profile from public.user_profiles where id=p_actor and account_status='ACTIVE';
    if not found then raise exception 'Active account required' using errcode='42501'; end if;
    select * into v from public.application_vendors where vendor_id=p_vendor or id::text=p_vendor or lower(btrim(vendor_name))=lower(btrim(p_vendor)) limit 1;
    if not found then raise exception 'Vendor not found' using errcode='P0002'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('id',tx.id,'timestamp',tx.transaction_timestamp,'amount',tx.amount,'currency',tx.currency,'vendor_name',tx.vendor_name,'risk_score',rs.risk_score,'risk_level',rs.risk_level,'alerts',coalesce(al.alerts,'[]'::jsonb),'cases',coalesce(ca.cases,'[]'::jsonb)) order by tx.transaction_timestamp desc),'[]'::jsonb)
      into txs from public.scoped_vendor_transactions(p_actor,v.vendor_id,v.vendor_name) tx left join lateral(select risk_score,risk_level from public.application_risk_scores where transaction_id=tx.id order by calculated_at desc limit 1) rs on true
      left join lateral(select jsonb_agg(jsonb_build_object('id',al.id,'severity',al.severity,'status',al.status,'created_at',al.created_at)) alerts from public.alerts al where al.transaction_id=tx.id and (profile.role='ADMIN' or public.can_access_team_alert(p_actor,al.id))) al on true
      left join lateral(select jsonb_agg(jsonb_build_object('id',ca.id,'case_number',ca.case_number,'status',ca.status,'priority',ca.priority)) cases from public.audit_cases ca where ca.transaction_id=tx.id and public.can_access_case(p_actor,ca.id)) ca on true
      where (v.vendor_id is not null and tx.vendor_id=v.vendor_id) or (v.vendor_id is null and lower(btrim(tx.vendor_name))=lower(btrim(v.vendor_name)));
    select coalesce(jsonb_agg(jsonb_build_object('transaction_id',rs.transaction_id,'risk_score',rs.risk_score,'risk_level',rs.risk_level,'scoring_version',rs.scoring_version,'calculated_at',rs.calculated_at) order by rs.calculated_at desc,rs.id desc),'[]'::jsonb)
      into risk_history from public.application_risk_scores rs join public.scoped_vendor_transactions(p_actor,v.vendor_id,v.vendor_name) tx on tx.id=rs.transaction_id
      where (v.vendor_id is not null and tx.vendor_id=v.vendor_id) or (v.vendor_id is null and lower(btrim(tx.vendor_name))=lower(btrim(v.vendor_name)));
    select coalesce(jsonb_agg(to_jsonb(h) order by h.created_at desc,h.id desc),'[]'::jsonb) into history
      from public.vendor_monitoring_history h where h.vendor_id=v.id and
        (profile.role='ADMIN' or h.actor_id=p_actor or exists(select 1 from public.vendor_monitoring_requests q
          where q.id=h.request_id and (q.requested_by=p_actor or profile.role='SUPERVISOR' and q.requester_team_id in
            (select t.id from public.audit_teams t where t.supervisor_id=p_actor and t.is_active))));
    select coalesce(jsonb_agg(to_jsonb(q) order by q.requested_at desc),'[]'::jsonb) into requests from public.vendor_monitoring_requests q where q.vendor_id=v.id and
      (profile.role='ADMIN' or q.requested_by=p_actor or profile.role='SUPERVISOR' and q.requester_team_id in (select t.id from public.audit_teams t where t.supervisor_id=p_actor and t.is_active));
    return jsonb_build_object('vendor',jsonb_build_object('id',coalesce(v.vendor_id,v.id::text),'vendorId',v.vendor_id,'name',v.vendor_name,'monitoringStatus',v.monitoring_status,'active',v.is_active),'transactions',txs,'risk_history',risk_history,'history',history,'requests',requests);
end;
$$;

create or replace function public.get_dashboard_summary(p_actor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.user_profiles; d public.primary_datasets; actor_team uuid; m record; alerts_count bigint;
    bulk bigint; evaluated bigint; summed numeric;
begin
  if exists(select 1 from public.user_profiles where id=p_actor and role='AUDITOR') then return public.auditor_dashboard(p_actor,false); end if;
    select * into actor from public.user_profiles where id=p_actor and account_status='ACTIVE';
    if not found then raise exception 'Active account required' using errcode='42501'; end if;
    select * into d from public.primary_datasets where id=public.primary_dataset_id();
    select id into actor_team from public.audit_teams where supervisor_id=p_actor and is_active;
    with latest as materialized (
      select distinct on(r.transaction_id) r.transaction_id,r.risk_score,r.risk_level
      from public.transaction_risk_scores r join public.application_transactions t on t.id=r.transaction_id
      where t.primary_rule_mask is null order by r.transaction_id,r.calculated_at desc,r.id desc
    ) select count(*) total,count(r.transaction_id) evaluated,
        count(*) filter(where r.risk_level='HIGH') high,count(*) filter(where r.risk_level='MEDIUM') medium,
        count(*) filter(where r.risk_level='LOW') low,coalesce(sum(r.risk_score),0) summed into m
      from public.application_transactions t left join latest r on r.transaction_id=t.id where t.primary_rule_mask is null;
    select count(*) into alerts_count from public.application_alerts a
      left join public.alert_assignments aa on aa.alert_id=a.id where a.status='ACTIVE' and
      (actor.role='ADMIN' or(actor.role='AUDITOR' and aa.status='ASSIGNED' and aa.assignee_id=p_actor)
       or(actor.role='SUPERVISOR' and actor_team is not null and(aa.alert_id is null or aa.team_id=actor_team)));
    bulk:=coalesce((d.summary->>'total')::bigint,0);
    evaluated:=bulk+m.evaluated;
    summed:=coalesce((d.summary->>'risk_sum_scaled')::numeric,0)/100+m.summed;
    return jsonb_build_object('total_transactions',bulk+m.total,'transactions_evaluated',evaluated,
      'high_risk_transactions',coalesce((d.summary->>'high')::bigint,0)+m.high,
      'medium_risk_transactions',coalesce((d.summary->>'medium')::bigint,0)+m.medium,
      'low_risk_transactions',coalesce((d.summary->>'low')::bigint,0)+m.low,
      'average_risk_score',case when evaluated=0 then 0 else round(summed/evaluated,2) end,
      'active_alerts',alerts_count,'generated_at',clock_timestamp(),
      'dataset',jsonb_build_object('id',d.id,'label',d.label,'currency',d.currency,'source_schema',d.source_schema));
end; $$;

create or replace function public.get_dashboard_categories(p_actor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  if exists(select 1 from public.user_profiles where id=p_actor and role='AUDITOR') then return public.auditor_dashboard(p_actor,true); end if;
    if not exists(select 1 from public.user_profiles where id=p_actor
      and account_status='ACTIVE' and role in ('ADMIN','SUPERVISOR','AUDITOR')) then
      raise exception 'Active account required' using errcode='42501';
    end if;
    if to_regclass('public.application_transactions') is not null then
      execute $query$
        with latest as materialized (
          select distinct on(r.transaction_id) r.transaction_id,r.risk_level
          from public.transaction_risk_scores r
          join public.application_transactions t on t.id=r.transaction_id
          where t.primary_rule_mask is null
          order by r.transaction_id,r.calculated_at desc,r.id desc
        ), categories as (
          select nullif(t.category,'') category,count(*) transactions,
            count(*) filter(where case when t.primary_rule_mask is not null
              then t.primary_risk_scaled>=7500 else r.risk_level='HIGH' end) high_risk_transactions
          from public.application_transactions t left join latest r on r.transaction_id=t.id
          group by nullif(t.category,'')
        ) select jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(c) order by c.transactions desc,c.category nulls last),'[]'::jsonb),
          'total_transactions',coalesce(sum(c.transactions),0),'scope','ORGANIZATION','generated_at',statement_timestamp())
          from categories c
      $query$ into result;
    else
      with latest as materialized (
        select distinct on(transaction_id) transaction_id,risk_level
        from public.transaction_risk_scores order by transaction_id,calculated_at desc,id desc
      ), categories as (
        select nullif(t.category,'') category,count(*) transactions,
          count(*) filter(where r.risk_level='HIGH') high_risk_transactions
        from public.transactions t left join latest r on r.transaction_id=t.id
        group by nullif(t.category,'')
      ) select jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(c) order by c.transactions desc,c.category nulls last),'[]'::jsonb),
        'total_transactions',coalesce(sum(c.transactions),0),'scope','ORGANIZATION','generated_at',statement_timestamp())
        into result from categories c;
    end if;
    return result;
end; $$;

create or replace function public.get_authoritative_analytics(
    p_actor uuid,
    p_period_days integer default 30
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    profile public.user_profiles;
    result jsonb;
    utc_today date;
    period_start date;
begin
  if exists(select 1 from public.user_profiles where id=p_actor and role='AUDITOR') then raise exception 'Assignment-scoped analytics unavailable' using errcode='42501'; end if;
    select * into profile
    from public.user_profiles
    where id = p_actor and account_status = 'ACTIVE';
    if not found then
        raise exception 'Active account required' using errcode = '42501';
    end if;
    if p_period_days not in (7, 30, 90) then
        raise exception 'Unsupported analytics period' using errcode = '22023';
    end if;

    utc_today := (clock_timestamp() at time zone 'UTC')::date;
    period_start := utc_today - (p_period_days - 1);

    with rule_definitions(rule_key, rule_name) as (
        values
            ('segregation_of_duties', 'Segregation of Duties'),
            ('approval_limits', 'Approval Limits'),
            ('duplicate_payment', 'Duplicate Payments'),
            ('invoice_splitting', 'Invoice Splitting'),
            ('ghost_vendors', 'Ghost Vendors')
    ), latest_evaluations as materialized (
        select distinct on (e.transaction_id)
            e.transaction_id, e.rule_results, e.evaluated_at
        from public.application_evaluations e
        order by e.transaction_id, e.evaluated_at desc, e.id desc
    ), flattened as materialized (
        select
            e.transaction_id,
            e.evaluated_at,
            rr.value ->> 'rule_key' as rule_key,
            rr.value ->> 'status' as status,
            coalesce(rr.value -> 'evidence', '{}'::jsonb) as evidence
        from latest_evaluations e
        cross join lateral jsonb_array_elements(
            coalesce(e.rule_results, '[]'::jsonb)
        ) as rr(value)
    ), evaluation_counts as (
        select
            transaction_id,
            count(*) filter (where status in ('PASSED', 'FAILED')) as executed_count
        from flattened
        group by transaction_id
    ), transaction_counts as (
        select
            count(*) as total_transactions,
            count(*) filter (where coalesce(ec.executed_count, 0) = 5) as fully_evaluated,
            count(*) filter (where coalesce(ec.executed_count, 0) > 0 and ec.executed_count < 5) as partially_evaluated,
            count(*) filter (where coalesce(ec.executed_count, 0) = 0) as not_evaluated,
            count(*) filter (where coalesce(ec.executed_count, 0) > 0) as evaluated_transactions
        from public.application_transactions t
        left join evaluation_counts ec on ec.transaction_id = t.id
    ), rule_coverage as (
        select
            d.rule_key,
            d.rule_name,
            count(*) filter (where f.status in ('PASSED', 'FAILED')) as evaluated,
            count(*) filter (where f.status = 'NOT_EVALUATED' or f.status is null) as not_evaluated
        from rule_definitions d
        cross join public.application_transactions t
        left join flattened f on f.transaction_id = t.id and f.rule_key = d.rule_key
        group by d.rule_key, d.rule_name
    ), missing_snapshot_transactions as (
        select t.id as transaction_id
        from public.application_transactions t
        left join latest_evaluations e on e.transaction_id = t.id
        where e.transaction_id is null
    ), exclusion_rows as (
        select
            f.rule_key,
            case
                when jsonb_array_length(coalesce(f.evidence -> 'missing_fields', '[]'::jsonb)) > 0
                  or jsonb_array_length(coalesce(f.evidence -> 'missing_any_of', '[]'::jsonb)) > 0
                    then 'MISSING_REQUIRED_FIELDS'
                when f.evidence ->> 'historical_context_available' = 'false'
                  or f.evidence ->> 'vendor_registry_available' = 'false'
                    then 'RULE_CONTEXT_UNAVAILABLE'
                else 'RULE_NOT_EVALUATED'
            end as reason
        from flattened f
        where f.status = 'NOT_EVALUATED'
        union all
        select d.rule_key, 'EVALUATION_SNAPSHOT_MISSING'
        from missing_snapshot_transactions m
        cross join rule_definitions d
    ), exclusions as (
        select rule_key, reason, count(*) as transaction_count
        from exclusion_rows
        group by rule_key, reason
    ), daily_dates as (
        select generate_series(period_start, utc_today, interval '1 day')::date as bucket_date
    ), latest_daily_risk as (
        select distinct on (
            rs.transaction_id,
            (rs.calculated_at at time zone 'UTC')::date
        )
            rs.transaction_id,
            (rs.calculated_at at time zone 'UTC')::date as bucket_date,
            rs.risk_score,
            rs.risk_level
        from public.application_risk_scores rs
        where (rs.calculated_at at time zone 'UTC')::date between period_start and utc_today
        order by
            rs.transaction_id,
            (rs.calculated_at at time zone 'UTC')::date,
            rs.calculated_at desc,
            rs.id desc
    ), daily_risk as (
        select
            bucket_date,
            round(avg(risk_score), 2) as average_risk_score,
            count(*) filter (where risk_level = 'HIGH') as high_risk_transactions,
            count(*) filter (where risk_level = 'MEDIUM') as medium_risk_transactions,
            count(*) filter (where risk_level = 'LOW') as low_risk_transactions
        from latest_daily_risk
        group by bucket_date
    ), daily_alerts as (
        select (a.created_at at time zone 'UTC')::date as bucket_date, count(*) as alerts_created
        from public.application_alerts a
        where (a.created_at at time zone 'UTC')::date between period_start and utc_today
          and (profile.role = 'ADMIN' or public.can_access_team_alert(p_actor, a.id))
        group by 1
    ), daily_closures as (
        select
            (c.closed_at at time zone 'UTC')::date as bucket_date,
            count(*) filter (where c.resolution_outcome = 'ISSUE_CONFIRMED') as confirmed_issues,
            count(*) filter (where c.resolution_outcome = 'FALSE_POSITIVE') as false_positives
        from public.audit_cases c
        where c.closed_at is not null
          and (c.closed_at at time zone 'UTC')::date between period_start and utc_today
          and public.can_access_case(p_actor, c.id)
        group by 1
    ), daily_rule_violations as (
        select (f.evaluated_at at time zone 'UTC')::date as bucket_date, f.rule_key, count(*) as violations
        from flattened f
        where f.status = 'FAILED'
          and (f.evaluated_at at time zone 'UTC')::date between period_start and utc_today
        group by 1, 2
    ), coverage_json as (
        select jsonb_build_object(
            'total_transactions', tc.total_transactions,
            'fully_evaluated', tc.fully_evaluated,
            'partially_evaluated', tc.partially_evaluated,
            'not_evaluated', tc.not_evaluated,
            'evaluated_transactions', tc.evaluated_transactions,
            'coverage_percent', case when tc.total_transactions = 0 then 0
                else round(tc.evaluated_transactions::numeric / tc.total_transactions * 100, 2) end,
            'by_rule', coalesce((
                select jsonb_agg(jsonb_build_object(
                    'rule_key', rc.rule_key,
                    'rule_name', rc.rule_name,
                    'evaluated_transactions', rc.evaluated,
                    'not_evaluated_transactions', rc.not_evaluated,
                    'coverage_percent', case when tc.total_transactions = 0 then 0
                        else round(rc.evaluated::numeric / tc.total_transactions * 100, 2) end
                ) order by rc.rule_key)
                from rule_coverage rc
            ), '[]'::jsonb),
            'exclusions', coalesce((
                select jsonb_agg(jsonb_build_object(
                    'rule_key', ex.rule_key, 'reason', ex.reason, 'transaction_count', ex.transaction_count
                ) order by ex.rule_key, ex.reason)
                from exclusions ex
            ), '[]'::jsonb)
        ) as value
        from transaction_counts tc
    ), risk_json as (
        select coalesce(jsonb_agg(jsonb_build_object(
            'date', d.bucket_date,
            'average_risk_score', r.average_risk_score,
            'high_risk_transactions', coalesce(r.high_risk_transactions, 0),
            'medium_risk_transactions', coalesce(r.medium_risk_transactions, 0),
            'low_risk_transactions', coalesce(r.low_risk_transactions, 0),
            'alerts_created', coalesce(a.alerts_created, 0),
            'confirmed_issues', coalesce(c.confirmed_issues, 0),
            'false_positives', coalesce(c.false_positives, 0)
        ) order by d.bucket_date), '[]'::jsonb) as value
        from daily_dates d
        left join daily_risk r using (bucket_date)
        left join daily_alerts a using (bucket_date)
        left join daily_closures c using (bucket_date)
    ), rule_json as (
        select coalesce(jsonb_agg(jsonb_build_object(
            'date', d.bucket_date,
            'rule_key', defs.rule_key,
            'rule_name', defs.rule_name,
            'violations', coalesce(v.violations, 0)
        ) order by d.bucket_date, defs.rule_key), '[]'::jsonb) as value
        from daily_dates d
        cross join rule_definitions defs
        left join daily_rule_violations v on v.bucket_date = d.bucket_date and v.rule_key = defs.rule_key
    )
    select jsonb_build_object(
        'period_days', p_period_days,
        'period_start', period_start,
        'period_end', utc_today + 1,
        'coverage', coverage_json.value,
        'risk_trends', risk_json.value,
        'rule_violation_trends', rule_json.value
    ) into result
    from coverage_json
    cross join risk_json
    cross join rule_json;

    return result;
end;
$$;

create or replace function public.create_case(
    p_actor uuid,p_source_type text,p_source_id text,p_title text,p_description text,
    p_priority text,p_department text default null,p_assigned_to uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.user_profiles; target public.user_profiles; source_transaction text; source_alert text;
    target_team uuid; case_team uuid; sla_hours integer; created public.audit_cases; supervisor uuid;
begin
    select * into actor from public.user_profiles where id=p_actor and account_status='ACTIVE' for share;
    if not found or actor.role not in ('AUDITOR','SUPERVISOR','ADMIN') then raise exception 'Case creation denied' using errcode='42501'; end if;
    if p_title is null or length(btrim(p_title)) not between 1 and 200 or p_description is null or length(btrim(p_description)) not between 1 and 5000
        or p_priority not in ('LOW','MEDIUM','HIGH','CRITICAL') or (p_department is not null and length(btrim(p_department)) not between 1 and 120)
        or p_source_id is null or length(btrim(p_source_id)) not between 1 and 200 then raise exception 'Invalid case payload' using errcode='22023'; end if;
    if p_source_type='ALERT' then
        select a.transaction_id into source_transaction from public.alerts a where a.id=p_source_id for update;
        if not found then raise exception 'Alert not found' using errcode='P0002'; end if;
        if not public.can_access_team_alert(p_actor,p_source_id) then raise exception 'Source alert access denied' using errcode='42501'; end if;
        source_alert:=p_source_id;
        select team_id into case_team from public.alert_assignments where alert_id=p_source_id and status='ASSIGNED';
    elsif p_source_type='TRANSACTION' then
        if actor.role='AUDITOR' then raise exception 'Auditor transaction-sourced case creation denied' using errcode='42501'; end if;
        if not exists(select 1 from public.transactions where id=p_source_id) then raise exception 'Transaction not found' using errcode='P0002'; end if;
        source_transaction:=p_source_id;
    else raise exception 'Invalid case source' using errcode='22023';
    end if;
    if actor.role='SUPERVISOR' then
        select id into target_team from public.audit_teams where supervisor_id=p_actor and is_active;
        if not found then raise exception 'Supervisor team not configured' using errcode='42501'; end if;
    elsif actor.role='AUDITOR' then
        select m.team_id into target_team from public.audit_team_memberships m join public.audit_teams t on t.id=m.team_id
          where m.user_id=p_actor and t.is_active;
        if not found then raise exception 'Auditor team not configured' using errcode='42501'; end if;
    end if;
    if case_team is null then case_team:=target_team; end if;
    if p_assigned_to is null then p_assigned_to:=p_actor; end if;
    select * into target from public.user_profiles where id=p_assigned_to and account_status='ACTIVE' for share;
    if not found then raise exception 'Active case assignee not found' using errcode='P0002'; end if;
    if actor.role='AUDITOR' and target.id<>p_actor then raise exception 'Only Supervisor/Admin may assign a case' using errcode='42501'; end if;
    if target.role in ('AUDITOR','SUPERVISOR') then
        if target.role='SUPERVISOR' then select id into target_team from public.audit_teams where supervisor_id=target.id and is_active;
        else select m.team_id into target_team from public.audit_team_memberships m join public.audit_teams t on t.id=m.team_id where m.user_id=target.id and t.is_active; end if;
        if target_team is null then raise exception 'Assignee has no active team' using errcode='42501'; end if;
        if actor.role='SUPERVISOR' and target_team<>(select id from public.audit_teams where supervisor_id=p_actor and is_active) then raise exception 'Cross-team case assignment denied' using errcode='42501'; end if;
        case_team:=target_team;
    elsif target.role<>'ADMIN' or actor.role<>'ADMIN' then raise exception 'Case assignee role denied' using errcode='42501';
    end if;
    select target_hours into sla_hours from public.case_sla_policies where priority=p_priority;
    insert into public.audit_cases(title,description,priority,department,source_type,source_id,alert_id,transaction_id,team_id,assigned_to,created_by,sla_target_hours,sla_due_at)
    values(btrim(p_title),btrim(p_description),p_priority,nullif(btrim(p_department),''),p_source_type,p_source_id,source_alert,source_transaction,case_team,p_assigned_to,p_actor,sla_hours,
        clock_timestamp()+make_interval(hours=>sla_hours)) returning * into created;
    insert into public.case_assignment_history(case_id,assignee_id,team_id,actor_id,actor_name,actor_role,action)
    values(created.id,p_assigned_to,case_team,p_actor,actor.name,actor.role,'ASSIGNED');
    insert into public.case_activity(case_id,actor_id,actor_name,actor_role,action,details)
    values(created.id,p_actor,actor.name,actor.role,'CASE_CREATED',jsonb_build_object('source_type',p_source_type,'source_id',p_source_id,'priority',p_priority));
    insert into public.audit_events(actor_id,actor_name,actor_role,action,resource_type,resource_id,outcome,details)
    values(p_actor,actor.name,actor.role,'CASE_CREATED','CASE',created.id::text,'SUCCESS',jsonb_build_object('case_number',created.case_number,'source_type',p_source_type,'source_id',p_source_id));
    if p_assigned_to<>p_actor then
        perform public.enqueue_user_notification(p_assigned_to,'case-assigned:'||created.id::text||':'||p_assigned_to::text,
            'CASE_ASSIGNED','Case assigned','A case was assigned to you.','CASE',created.id::text,'NORMAL');
    end if;
    if case_team is not null then
        select supervisor_id into supervisor from public.audit_teams where id=case_team and is_active;
        if supervisor is not null and supervisor not in (p_actor,p_assigned_to) then
            perform public.enqueue_user_notification(supervisor,'case-created:'||created.id::text||':'||supervisor::text,
                'CASE_ASSIGNED','Case created in your team','A case was created in your team.','CASE',created.id::text,'NORMAL');
        end if;
    end if;
    return to_jsonb(created)||jsonb_build_object('assigned_to_name',target.name,'case_reference','CASE-'||lpad(created.case_number::text,6,'0'));
end;
$$;

create or replace function public.record_review_action(
    p_actor uuid,p_resource_type text,p_resource_id text,p_action text,p_note text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
    u public.user_profiles; t public.transactions; a public.alerts; current_status text;
    mapped_action text; record_row public.review_records; event_team uuid;
begin
    select * into u from public.user_profiles where id=p_actor for share;
    if not found or u.account_status<>'ACTIVE' or u.role not in ('AUDITOR','SUPERVISOR','ADMIN') then
        raise exception 'Review permission denied' using errcode='42501';
    end if;
    if p_resource_type not in ('TRANSACTION','ALERT') or p_action not in ('REVIEWED','REOPENED','NOTE_ADDED') then
        raise exception 'Invalid review action' using errcode='22023';
    end if;
    if p_note is not null and length(p_note)>2000 then raise exception 'Review note is too long' using errcode='22023'; end if;
    if p_action='NOTE_ADDED' and coalesce(length(btrim(p_note)),0)=0 then raise exception 'A review note is required' using errcode='22023'; end if;

    if p_resource_type='TRANSACTION' then
        if not public.can_read_application_transaction(p_actor,p_resource_id) then raise exception 'Review target not found' using errcode='P0002'; end if;
        select * into t from public.transactions where id=p_resource_id for update;
        if not found then raise exception 'Review target not found' using errcode='P0002'; end if;
        select status into current_status from public.transaction_review_states where transaction_id=p_resource_id for update;
        if p_action='REVIEWED' then
            if current_status='REVIEWED' then raise exception 'Review is already complete' using errcode='23505'; end if;
            insert into public.transaction_review_states(transaction_id,status,updated_by,updated_at)
            values(p_resource_id,'REVIEWED',p_actor,clock_timestamp())
            on conflict(transaction_id) do update set status='REVIEWED',updated_by=excluded.updated_by,updated_at=excluded.updated_at;
        elsif p_action='REOPENED' then
            if current_status is distinct from 'REVIEWED' then raise exception 'Review is not complete' using errcode='23505'; end if;
            update public.transaction_review_states set status='ACTIVE',updated_by=p_actor,updated_at=clock_timestamp()
            where transaction_id=p_resource_id;
        end if;
        insert into public.review_records(resource_type,resource_id,transaction_id,actor_id,actor_name,actor_role,action,note)
        values('TRANSACTION',p_resource_id,p_resource_id,p_actor,u.name,u.role,p_action,nullif(btrim(p_note),'')) returning * into record_row;
        mapped_action:=case p_action when 'REVIEWED' then 'TRANSACTION_REVIEWED' when 'REOPENED' then 'TRANSACTION_REOPENED' else 'REVIEW_NOTE_ADDED' end;
    else
        if not public.can_access_team_alert(p_actor,p_resource_id) then raise exception 'Alert review scope denied' using errcode='42501'; end if;
        select * into a from public.alerts where id=p_resource_id for update;
        if not found then raise exception 'Review target not found' using errcode='P0002'; end if;
        current_status:=a.status;
        select team_id into event_team from public.alert_assignments where alert_id=p_resource_id;
        if event_team is null and u.role='SUPERVISOR' then
            select id into event_team from public.audit_teams where supervisor_id=p_actor and is_active;
        end if;
        if p_action='REVIEWED' then
            if current_status='REVIEWED' then raise exception 'Review is already complete' using errcode='23505'; end if;
            update public.alerts set status='REVIEWED',reviewed_at=clock_timestamp() where id=p_resource_id returning * into a;
        elsif p_action='REOPENED' then
            if current_status<>'REVIEWED' then raise exception 'Review is not complete' using errcode='23505'; end if;
            update public.alerts set status='ACTIVE',reviewed_at=null where id=p_resource_id returning * into a;
        end if;
        insert into public.review_records(resource_type,resource_id,transaction_id,alert_id,actor_id,actor_name,actor_role,action,note)
        values('ALERT',p_resource_id,a.transaction_id,p_resource_id,p_actor,u.name,u.role,p_action,nullif(btrim(p_note),'')) returning * into record_row;
        mapped_action:=case p_action when 'REVIEWED' then 'ALERT_REVIEWED' when 'REOPENED' then 'ALERT_REOPENED' else 'REVIEW_NOTE_ADDED' end;
    end if;

    insert into public.audit_events(actor_id,actor_name,actor_role,action,resource_type,resource_id,outcome,details)
    values(p_actor,u.name,u.role,mapped_action,p_resource_type,p_resource_id,'SUCCESS',
        jsonb_build_object('review_record_id',record_row.id,'action',p_action)
            || case when event_team is null then '{}'::jsonb else jsonb_build_object('team_id',event_team) end);
    if p_resource_type='ALERT' then
        return jsonb_build_object('record',to_jsonb(record_row),'alert',to_jsonb(a));
    end if;
    return jsonb_build_object('record',to_jsonb(record_row),'transaction_review_status',case when p_action='REOPENED' then 'NOT_REVIEWED' else 'REVIEWED' end);
end;
$$;

create or replace function public.list_scoped_review_records(
    p_actor uuid,p_resource_type text,p_resource_id text,p_page integer,p_page_size integer
) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.user_profiles;
begin
    if p_page<1 or p_page_size<1 or p_page_size>100 or p_resource_type not in ('TRANSACTION','ALERT') then
        raise exception 'Invalid review-history query' using errcode='22023';
    end if;
    select * into actor from public.user_profiles where id=p_actor and account_status='ACTIVE' for share;
    if not found or actor.role not in ('AUDITOR','SUPERVISOR','ADMIN') then raise exception 'Review-history access denied' using errcode='42501'; end if;
    if p_resource_type='ALERT' and not public.can_access_team_alert(p_actor,p_resource_id) then
        raise exception 'Alert review scope denied' using errcode='42501';
    end if;
    if p_resource_type='TRANSACTION' and not public.can_read_application_transaction(p_actor,p_resource_id) then
        raise exception 'Review target not found' using errcode='P0002';
    end if;
    return (
        with scoped as materialized (select r.* from public.review_records r where r.resource_type=p_resource_type and r.resource_id=p_resource_id),
        page_rows as (select * from scoped order by created_at desc,id desc limit p_page_size offset (p_page-1)*p_page_size)
        select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc,r.id desc) from page_rows r),'[]'::jsonb),
            'total',(select count(*) from scoped),'page',p_page,'page_size',p_page_size)
    );
end;
$$;

revoke all on function public.auditor_transaction_ids(uuid),public.auditor_transaction_rows(uuid,boolean,boolean),
 public.read_auditor_transactions(uuid,boolean,text,integer,integer,text,text,text,text,text,boolean,boolean),
 public.can_read_application_transaction(uuid,text),public.scoped_vendor_transactions(uuid,text,text),public.auditor_dashboard(uuid,boolean)
 from public,anon,authenticated;
grant execute on function public.auditor_transaction_ids(uuid),public.auditor_transaction_rows(uuid,boolean,boolean),
 public.read_auditor_transactions(uuid,boolean,text,integer,integer,text,text,text,text,text,boolean,boolean),
 public.can_read_application_transaction(uuid,text),public.scoped_vendor_transactions(uuid,text,text),public.auditor_dashboard(uuid,boolean)
 to service_role;
notify pgrst, 'reload schema';
commit;
