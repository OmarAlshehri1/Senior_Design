-- EXPO Phase 9. Explicit Admin/Supervisor audit-scope assignments for Auditors.
--
-- Apply after 20261130220000_auditor_transaction_visibility.sql and
-- 20261201090000_restore_dataset_aware_analytics.sql. No backfill; no existing
-- row changes. Auditor visibility becomes the DISTINCT UNION of:
--   current alert assignment grants            (Phase 3, unchanged)
--   trusted current case assignment grants     (Phase 3, unchanged)
--   active TRANSACTION scope assignments       (new)
--   transactions of active VENDOR assignments  (new, same registry dataset)
--   transactions of active CATEGORY assignments (new, same dataset)
-- Every Auditor read (list/search/filter/count/sort/page/detail/review
-- history/Dashboard/vendor metrics) already derives from
-- auditor_transaction_ids(), so it is the only grant function replaced here.
-- Grants are read on every request; revocation needs no cache invalidation.
begin;

create table public.audit_scope_assignments (
    id uuid primary key default gen_random_uuid(),
    auditor_id uuid not null references public.user_profiles(id),
    scope_type text not null check (scope_type in ('TRANSACTION','VENDOR','CATEGORY')),
    -- Exactly one referenced target per scope type (see audit_scope_target_shape).
    transaction_id text references public.transactions(id) on delete cascade,
    vendor_ref bigint references public.approved_vendors(id) on delete cascade,
    category_dataset_id smallint references public.primary_datasets(id) on delete cascade,
    category text check (category is null or length(category) between 1 and 200),
    team_id uuid references public.audit_teams(id),
    assigned_by uuid not null references public.user_profiles(id),
    assigned_by_role text not null check (assigned_by_role in ('ADMIN','SUPERVISOR')),
    created_at timestamptz not null default clock_timestamp(),
    revoked_at timestamptz,
    revoked_by uuid references public.user_profiles(id),
    constraint audit_scope_target_shape check (
        (scope_type='TRANSACTION' and transaction_id is not null and vendor_ref is null and category is null and category_dataset_id is null)
        or (scope_type='VENDOR' and vendor_ref is not null and transaction_id is null and category is null and category_dataset_id is null)
        or (scope_type='CATEGORY' and category is not null and category_dataset_id is not null and transaction_id is null and vendor_ref is null)),
    constraint audit_scope_revocation_shape check ((revoked_at is null)=(revoked_by is null)
        and (revoked_at is null or revoked_at>=created_at))
);
-- One active grant per auditor and target; revoked rows remain as history.
create unique index audit_scope_active_target_idx on public.audit_scope_assignments(
    auditor_id,scope_type,coalesce(transaction_id,''),coalesce(vendor_ref,0),coalesce(category_dataset_id,0),coalesce(category,''))
    where revoked_at is null;
create index audit_scope_active_auditor_idx on public.audit_scope_assignments(auditor_id,scope_type) where revoked_at is null;
-- Category grants resolve by (dataset, exact category); vendor grants already use transactions_dataset_vendor_time_idx.
create index if not exists transactions_dataset_category_idx on public.transactions(dataset_id,category);

alter table public.audit_scope_assignments enable row level security;
revoke all on table public.audit_scope_assignments from public,anon,authenticated;
grant select,insert,update on table public.audit_scope_assignments to service_role;

-- Assignment facts are immutable; the only permitted change is a single revocation.
create function public.guard_audit_scope_assignment_update()
returns trigger language plpgsql set search_path='' as $$
begin
    if old.revoked_at is not null or new.revoked_at is null
        or (to_jsonb(new)-'revoked_at'-'revoked_by') is distinct from (to_jsonb(old)-'revoked_at'-'revoked_by') then
        raise exception 'Audit scope assignments can only be revoked once' using errcode='23514';
    end if;
    return new;
end; $$;
create trigger audit_scope_assignment_update_guard before update on public.audit_scope_assignments
    for each row execute function public.guard_audit_scope_assignment_update();
revoke all on function public.guard_audit_scope_assignment_update() from public,anon,authenticated;

-- Replaces the Phase 3 grant function (same signature); alert/case branches are unchanged.
create or replace function public.auditor_transaction_ids(p_actor uuid)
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
          and h.created_at=latest.created_at and (h.assignee_id<>c.assigned_to or h.actor_role not in ('ADMIN','SUPERVISOR')))))
    union
    select s.transaction_id from public.audit_scope_assignments s
      where s.auditor_id=p_actor and s.revoked_at is null and s.scope_type='TRANSACTION'
    union
    select t.id from public.audit_scope_assignments s join public.approved_vendors v on v.id=s.vendor_ref
      join public.transactions t on t.dataset_id=v.dataset_id and t.vendor_id=v.vendor_id
      where s.auditor_id=p_actor and s.revoked_at is null and s.scope_type='VENDOR' and v.vendor_id is not null
    union
    select t.id from public.audit_scope_assignments s join public.approved_vendors v on v.id=s.vendor_ref
      join public.transactions t on t.dataset_id=v.dataset_id and lower(btrim(t.vendor_name))=lower(btrim(v.vendor_name))
      where s.auditor_id=p_actor and s.revoked_at is null and s.scope_type='VENDOR' and v.vendor_id is null
    union
    select t.id from public.audit_scope_assignments s
      join public.transactions t on t.dataset_id=s.category_dataset_id and t.category=s.category
      where s.auditor_id=p_actor and s.revoked_at is null and s.scope_type='CATEGORY';
end; $$;

-- Admin: any active Auditor. Supervisor: active Auditors in the Supervisor's active team.
-- Returns the Auditor's team (nullable for Admin) or raises 42501.
create function public.audit_scope_manager_team(p_actor uuid,p_auditor uuid)
returns uuid language plpgsql stable security definer set search_path='' as $$
declare actor public.user_profiles; target public.user_profiles; auditor_team uuid;
begin
    select * into actor from public.user_profiles where id=p_actor and account_status='ACTIVE';
    if not found or actor.role not in ('ADMIN','SUPERVISOR') then
        raise exception 'Audit scope management denied' using errcode='42501';
    end if;
    select * into target from public.user_profiles where id=p_auditor and role='AUDITOR' and account_status='ACTIVE';
    if not found then raise exception 'Active Auditor required' using errcode='42501'; end if;
    select m.team_id into auditor_team from public.audit_team_memberships m join public.audit_teams t on t.id=m.team_id
        where m.user_id=p_auditor and t.is_active limit 1;
    if actor.role='SUPERVISOR' and (auditor_team is null or not exists(
        select 1 from public.audit_teams t where t.id=auditor_team and t.supervisor_id=p_actor and t.is_active)) then
        raise exception 'Cross-team audit scope management denied' using errcode='42501';
    end if;
    return auditor_team;
end; $$;

-- Readable labels for UI and audit details. Never trusted for authorization.
create function public.audit_scope_assignment_json(s public.audit_scope_assignments)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object('id',s.id,'auditor_id',s.auditor_id,'scope_type',s.scope_type,'created_at',s.created_at,
        'assigned_by',s.assigned_by,'assigned_by_role',s.assigned_by_role,
        'assigned_by_name',(select name from public.user_profiles where id=s.assigned_by),
        'target',case s.scope_type
          when 'TRANSACTION' then (select jsonb_build_object('id',t.id,'label',t.id,'vendor_name',t.vendor_name,'amount',t.amount,
              'currency',t.currency,'category',t.category,'transaction_timestamp',t.transaction_timestamp,
              'dataset_active',t.dataset_id=public.primary_dataset_id()) from public.transactions t where t.id=s.transaction_id)
          when 'VENDOR' then (select jsonb_build_object('id',v.id::text,'label',v.vendor_name,'vendor_id',v.vendor_id,
              'dataset_label',d.label,'dataset_active',v.dataset_id=public.primary_dataset_id())
              from public.approved_vendors v join public.primary_datasets d on d.id=v.dataset_id where v.id=s.vendor_ref)
          else (select jsonb_build_object('id',s.category,'label',s.category,'dataset_label',d.label,
              'dataset_active',s.category_dataset_id=public.primary_dataset_id()) from public.primary_datasets d where d.id=s.category_dataset_id)
        end);
$$;

create function public.list_audit_scope_assignments(p_actor uuid,p_auditor uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare target public.user_profiles; can_manage boolean:=true;
begin
    -- An active Auditor may read only their own scope; managers follow audit_scope_manager_team.
    if p_actor=p_auditor and exists(select 1 from public.user_profiles where id=p_actor and role='AUDITOR' and account_status='ACTIVE') then
        can_manage:=false;
    else
        perform public.audit_scope_manager_team(p_actor,p_auditor);
    end if;
    select * into target from public.user_profiles where id=p_auditor;
    return jsonb_build_object('auditor',jsonb_build_object('id',target.id,'name',target.name,'email',target.email),
        'can_manage',can_manage,
        'items',coalesce((select jsonb_agg(public.audit_scope_assignment_json(s) order by s.scope_type,s.created_at,s.id)
            from public.audit_scope_assignments s where s.auditor_id=p_auditor and s.revoked_at is null),'[]'::jsonb));
end; $$;

create function public.assign_audit_scope(p_actor uuid,p_auditor uuid,p_scope_type text,p_target text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.user_profiles; auditor_team uuid; created public.audit_scope_assignments;
    target_tx text; target_vendor bigint; target_category text; target_dataset smallint;
begin
    -- Lock the actor and auditor rows so role/status changes serialize with assignment.
    select * into actor from public.user_profiles where id=p_actor for share;
    perform 1 from public.user_profiles where id=p_auditor for share;
    auditor_team:=public.audit_scope_manager_team(p_actor,p_auditor);
    if p_scope_type is null or p_scope_type not in ('TRANSACTION','VENDOR','CATEGORY')
        or p_target is null or length(btrim(p_target)) not between 1 and 200 then
        raise exception 'Invalid audit scope assignment' using errcode='22023';
    end if;
    if p_scope_type='TRANSACTION' then
        -- Any READY dataset row (current or archived detail) is a valid referenced target.
        select t.id into target_tx from public.application_transaction_details t where t.id=p_target;
        if not found then raise exception 'Transaction not found' using errcode='P0002'; end if;
    elsif p_scope_type='VENDOR' then
        if p_target !~ '^[0-9]{1,18}$' then raise exception 'Vendor not found' using errcode='P0002'; end if;
        select v.id into target_vendor from public.application_vendors v where v.id=p_target::bigint;
        if not found then raise exception 'Vendor not found' using errcode='P0002'; end if;
    else
        target_dataset:=public.primary_dataset_id();
        select t.category into target_category from public.transactions t
            where t.dataset_id=target_dataset and t.category=p_target limit 1;
        if not found then raise exception 'Category not found' using errcode='P0002'; end if;
    end if;
    begin
        insert into public.audit_scope_assignments(auditor_id,scope_type,transaction_id,vendor_ref,category_dataset_id,category,
            team_id,assigned_by,assigned_by_role)
        values(p_auditor,p_scope_type,target_tx,target_vendor,target_dataset,target_category,auditor_team,p_actor,actor.role)
        returning * into created;
    exception when unique_violation then
        raise exception 'Audit scope already assigned' using errcode='23505';
    end;
    insert into public.audit_events(actor_id,actor_name,actor_role,action,resource_type,resource_id,outcome,details)
    values(p_actor,actor.name,actor.role,'AUDIT_SCOPE_ASSIGNED','AUDIT_SCOPE',created.id::text,'SUCCESS',
        jsonb_build_object('auditor_id',p_auditor,'scope_type',p_scope_type,'target',coalesce(target_tx,target_vendor::text,target_category))
        || case when auditor_team is null then '{}'::jsonb else jsonb_build_object('team_id',auditor_team) end);
    perform public.enqueue_user_notification(p_auditor,'audit-scope-assigned:'||created.id::text,'REVIEW_REQUIRED',
        'Audit scope assigned','New transactions were added to your assigned audit scope.','AUDIT_SCOPE',created.id::text,'NORMAL');
    return public.audit_scope_assignment_json(created);
end; $$;

create function public.revoke_audit_scope(p_actor uuid,p_assignment uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.user_profiles; row_value public.audit_scope_assignments;
begin
    select * into actor from public.user_profiles where id=p_actor for share;
    select * into row_value from public.audit_scope_assignments where id=p_assignment for update;
    if not found then raise exception 'Audit scope assignment not found' using errcode='P0002'; end if;
    -- Authorization precedes revealing revocation state.
    perform public.audit_scope_manager_team(p_actor,row_value.auditor_id);
    if row_value.revoked_at is not null then raise exception 'Audit scope already revoked' using errcode='23505'; end if;
    update public.audit_scope_assignments set revoked_at=greatest(clock_timestamp(),row_value.created_at),revoked_by=p_actor
        where id=p_assignment returning * into row_value;
    insert into public.audit_events(actor_id,actor_name,actor_role,action,resource_type,resource_id,outcome,details)
    values(p_actor,actor.name,actor.role,'AUDIT_SCOPE_REVOKED','AUDIT_SCOPE',row_value.id::text,'SUCCESS',
        jsonb_build_object('auditor_id',row_value.auditor_id,'scope_type',row_value.scope_type,
            'target',coalesce(row_value.transaction_id,row_value.vendor_ref::text,row_value.category))
        || case when row_value.team_id is null then '{}'::jsonb else jsonb_build_object('team_id',row_value.team_id) end);
    return jsonb_build_object('id',row_value.id,'revoked_at',row_value.revoked_at);
end; $$;

-- Bounded, searchable target pickers (no giant dropdowns). Managers only.
create function public.search_audit_scope_targets(p_actor uuid,p_scope_type text,p_search text default null,p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare term text:=nullif(lower(btrim(coalesce(p_search,''))),''); result jsonb;
begin
    if not exists(select 1 from public.user_profiles where id=p_actor and account_status='ACTIVE' and role in ('ADMIN','SUPERVISOR')) then
        raise exception 'Audit scope management denied' using errcode='42501';
    end if;
    if p_scope_type is null or p_scope_type not in ('TRANSACTION','VENDOR','CATEGORY') or p_limit is null or p_limit not between 1 and 50
        or length(coalesce(p_search,''))>100 then raise exception 'Invalid audit scope search' using errcode='22023'; end if;
    if p_scope_type='TRANSACTION' then
        with matches as (select t.id,t.vendor_name,t.amount,t.currency,t.category,t.transaction_timestamp from public.application_transactions t
            where term is null or strpos(lower(t.id),term)>0 or strpos(lower(coalesce(t.vendor_name,'')),term)>0
            order by t.transaction_timestamp desc nulls last,t.id limit p_limit+1)
        select jsonb_build_object('items',coalesce((select jsonb_agg(jsonb_build_object('target',m.id,'label',m.id,'vendor_name',m.vendor_name,
            'amount',m.amount,'currency',m.currency,'category',m.category,'transaction_timestamp',m.transaction_timestamp)
            order by m.transaction_timestamp desc nulls last,m.id) from (select * from matches order by transaction_timestamp desc nulls last,id limit p_limit) m),'[]'::jsonb),
            'truncated',(select count(*)>p_limit from matches)) into result;
    elsif p_scope_type='VENDOR' then
        with matches as (select v.id,v.vendor_id,v.vendor_name,v.monitoring_status from public.application_vendors v
            where term is null or strpos(lower(v.vendor_name),term)>0 or strpos(lower(coalesce(v.vendor_id,'')),term)>0
            order by v.vendor_name,v.id limit p_limit+1)
        select jsonb_build_object('items',coalesce((select jsonb_agg(jsonb_build_object('target',m.id::text,'label',m.vendor_name,'vendor_id',m.vendor_id,
            'monitoring_status',m.monitoring_status) order by m.vendor_name,m.id) from (select * from matches order by vendor_name,id limit p_limit) m),'[]'::jsonb),
            'truncated',(select count(*)>p_limit from matches)) into result;
    else
        with matches as (select t.category,count(*) transactions from public.application_transactions t
            where t.category is not null and btrim(t.category)<>'' and (term is null or strpos(lower(t.category),term)>0)
            group by t.category order by count(*) desc,t.category limit p_limit+1)
        select jsonb_build_object('items',coalesce((select jsonb_agg(jsonb_build_object('target',m.category,'label',m.category,'transactions',m.transactions)
            order by m.transactions desc,m.category) from (select * from matches order by transactions desc,category limit p_limit) m),'[]'::jsonb),
            'truncated',(select count(*)>p_limit from matches)) into result;
    end if;
    return result;
end; $$;

revoke all on function public.audit_scope_manager_team(uuid,uuid),public.audit_scope_assignment_json(public.audit_scope_assignments),
    public.list_audit_scope_assignments(uuid,uuid),public.assign_audit_scope(uuid,uuid,text,text),
    public.revoke_audit_scope(uuid,uuid),public.search_audit_scope_targets(uuid,text,text,integer)
    from public,anon,authenticated;
grant execute on function public.list_audit_scope_assignments(uuid,uuid),public.assign_audit_scope(uuid,uuid,text,text),
    public.revoke_audit_scope(uuid,uuid),public.search_audit_scope_targets(uuid,text,text,integer)
    to service_role;
-- auditor_transaction_ids keeps the Phase 3 grants (service_role only).
revoke all on function public.auditor_transaction_ids(uuid) from public,anon,authenticated;
grant execute on function public.auditor_transaction_ids(uuid) to service_role;
notify pgrst, 'reload schema';
commit;
