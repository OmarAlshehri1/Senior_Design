-- EXPO: case collaborators, case-message notifications, and Auditor risk warnings.
--
-- Apply after 20261201091000_audit_scope_assignments.sql. Additive: one new
-- table, new RPCs, and same-signature replacements whose previous behavior is a
-- strict subset of the new behavior. No existing row is changed.
--
-- 1. case_participants: a Supervisor (of the case team) or Admin may add an
--    active Auditor of the SAME case team as a collaborator. Collaborators may
--    read the case, post messages and attach evidence. They cannot change status,
--    request closure or reassign (those RPCs still require the assignee or a
--    manager). Access ends when the collaborator is removed or leaves the team.
-- 2. add_case_comment also notifies the other people on the case.
-- 3. Assigning an active MEDIUM/HIGH alert of the active dataset to someone sends
--    that assignee the MEDIUM/HIGH risk-alert notification (the prominent warning)
--    instead of the plain assignment notice. Team Supervisor copies are unchanged.
-- 4. A new MEDIUM/HIGH alert also notifies Auditors whose ACTIVE audit scope
--    already contains the alert's transaction. The notification points at the
--    TRANSACTION (which the Auditor may open), never at the unassigned alert.
begin;

create table public.case_participants (
    id uuid primary key default gen_random_uuid(),
    case_id uuid not null references public.audit_cases(id) on delete restrict,
    user_id uuid not null references public.user_profiles(id) on delete restrict,
    added_by uuid not null references public.user_profiles(id) on delete restrict,
    added_by_role text not null check (added_by_role in ('SUPERVISOR','ADMIN')),
    added_at timestamptz not null default clock_timestamp(),
    removed_at timestamptz,
    removed_by uuid references public.user_profiles(id) on delete restrict,
    constraint case_participant_removal_shape check ((removed_at is null)=(removed_by is null)
        and (removed_at is null or removed_at>=added_at))
);
create unique index case_participants_active_idx on public.case_participants(case_id,user_id) where removed_at is null;
create index case_participants_user_idx on public.case_participants(user_id,case_id) where removed_at is null;

-- Facts are append-only; the only permitted change is a single removal.
create function public.guard_case_participant_update()
returns trigger language plpgsql set search_path='' as $$
begin
    if tg_op<>'UPDATE' or old.removed_at is not null or new.removed_at is null
        or (to_jsonb(new)-'removed_at'-'removed_by') is distinct from (to_jsonb(old)-'removed_at'-'removed_by') then
        raise exception 'Case participants can only be removed once' using errcode='23514';
    end if;
    return new;
end; $$;
create trigger case_participant_update_guard before update or delete on public.case_participants
    for each row execute function public.guard_case_participant_update();

alter table public.case_participants enable row level security;
revoke all on table public.case_participants from public,anon,authenticated;
grant select on table public.case_participants to service_role;
revoke insert,update,delete on table public.case_participants from service_role;
revoke all on function public.guard_case_participant_update() from public,anon,authenticated;

alter table public.case_activity drop constraint case_activity_action_check;
alter table public.case_activity add constraint case_activity_action_check check(action in
 ('CASE_CREATED','CASE_ASSIGNED','CASE_REASSIGNED','CASE_STATUS_CHANGED','CASE_ESCALATED',
  'CASE_COMMENT_ADDED','EVIDENCE_ADDED','EVIDENCE_REJECTED','CASE_CLOSURE_REQUESTED',
  'CASE_CLOSURE_APPROVED','CASE_CLOSURE_REJECTED','SLA_OVERDUE','EVIDENCE_SCAN',
  'CASE_PARTICIPANT_ADDED','CASE_PARTICIPANT_REMOVED'));

alter table public.user_notifications drop constraint user_notifications_type_check;
alter table public.user_notifications add constraint user_notifications_type_check check (type in (
  'HIGH_RISK_ALERT','MEDIUM_RISK_ALERT','ALERT_ASSIGNED','ALERT_REASSIGNED','REVIEW_REQUIRED',
  'ACCESS_REQUEST_SUBMITTED','ACCESS_REQUEST_APPROVED','ACCOUNT_LOCKED','ACCOUNT_UNLOCKED',
  'ACCOUNT_UNLOCK_REQUESTED','ACCOUNT_UNLOCK_REJECTED','SECURITY_ALERT','SYSTEM_NOTICE',
  'CASE_ASSIGNED','CASE_ESCALATED','CASE_CLOSURE_REQUESTED','CASE_CLOSURE_APPROVED','CASE_CLOSURE_REJECTED',
  'SLA_DUE_SOON','SLA_OVERDUE','VENDOR_WATCHLIST_REQUEST','VENDOR_WATCHLIST_APPROVED',
  'VENDOR_BLOCK_REQUEST','VENDOR_BLOCKED','CASE_COMMENT_ADDED'));

-- A collaborator grant is live only while the row is active AND the Auditor is
-- still a member of the case's active team.
create function public.is_case_collaborator(p_actor uuid,p_case uuid)
returns boolean language sql stable security definer set search_path='' as $$
    select exists (
        select 1 from public.case_participants p
        join public.audit_cases c on c.id=p.case_id
        join public.user_profiles u on u.id=p.user_id and u.role='AUDITOR' and u.account_status='ACTIVE'
        join public.audit_team_memberships m on m.user_id=p.user_id and m.team_id=c.team_id
        join public.audit_teams t on t.id=m.team_id and t.is_active
        where p.case_id=p_case and p.user_id=p_actor and p.removed_at is null
    );
$$;

create or replace function public.can_access_case(p_actor uuid,p_case uuid)
returns boolean language sql stable security definer set search_path='' as $$
    select exists (
        select 1 from public.user_profiles u join public.audit_cases c on c.id=p_case
        where u.id=p_actor and u.account_status='ACTIVE' and (
            u.role='ADMIN'
            or (u.role='AUDITOR' and c.assigned_to=p_actor)
            or (u.role='AUDITOR' and public.is_case_collaborator(p_actor,p_case))
            or (u.role='SUPERVISOR' and exists (
                select 1 from public.audit_teams t where t.id=c.team_id and t.supervisor_id=p_actor and t.is_active
            ))
        )
    );
$$;

create or replace function public.list_cases(
    p_actor uuid,p_page integer default 1,p_page_size integer default 25,
    p_status text default null,p_priority text default null,p_search text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.user_profiles; team uuid; result_items jsonb; result_total bigint;
begin
    select * into actor from public.user_profiles where id=p_actor and account_status='ACTIVE';
    if not found then raise exception 'Active account required' using errcode='42501'; end if;
    if actor.role not in ('AUDITOR','SUPERVISOR','ADMIN') then raise exception 'Case access denied' using errcode='42501'; end if;
    if p_page<1 or p_page_size<1 or p_page_size>100
       or (p_status is not null and p_status not in ('OPEN','INVESTIGATING','ESCALATED','RESOLUTION_REQUESTED','RESOLVED','CLOSED'))
       or (p_priority is not null and p_priority not in ('LOW','MEDIUM','HIGH','CRITICAL'))
       or (p_search is not null and length(p_search)>100) then
        raise exception 'Invalid case query' using errcode='22023';
    end if;
    if actor.role='SUPERVISOR' then
        select id into team from public.audit_teams where supervisor_id=p_actor and is_active;
        if not found then raise exception 'Supervisor team not configured' using errcode='42501'; end if;
    end if;
    with scoped as materialized (
        select c.id from public.audit_cases c
        where (actor.role='ADMIN' or (actor.role='AUDITOR' and (c.assigned_to=p_actor or public.is_case_collaborator(p_actor,c.id)))
            or (actor.role='SUPERVISOR' and c.team_id=team))
            and (p_status is null or c.status=p_status)
            and (p_priority is null or c.priority=p_priority)
            and (p_search is null or c.title ilike '%'||p_search||'%' or c.case_number::text ilike '%'||p_search||'%'
                or ('CASE-'||lpad(c.case_number::text,6,'0')) ilike '%'||p_search||'%'
                or c.transaction_id ilike '%'||p_search||'%' or coalesce(c.alert_id,'') ilike '%'||p_search||'%')
    )
    select count(*) into result_total from scoped;
    with scoped as materialized (
        select c.*,p.name as assigned_to_name,creator.name as created_by_name,
            (actor.role='AUDITOR' and c.assigned_to<>p_actor) as viewer_is_collaborator,
            (select count(*) from public.case_participants cp where cp.case_id=c.id and cp.removed_at is null) as collaborator_count
        from public.audit_cases c
        join public.user_profiles p on p.id=c.assigned_to
        join public.user_profiles creator on creator.id=c.created_by
        where (actor.role='ADMIN' or (actor.role='AUDITOR' and (c.assigned_to=p_actor or public.is_case_collaborator(p_actor,c.id)))
            or (actor.role='SUPERVISOR' and c.team_id=team))
            and (p_status is null or c.status=p_status)
            and (p_priority is null or c.priority=p_priority)
            and (p_search is null or c.title ilike '%'||p_search||'%' or c.case_number::text ilike '%'||p_search||'%'
                or ('CASE-'||lpad(c.case_number::text,6,'0')) ilike '%'||p_search||'%'
                or c.transaction_id ilike '%'||p_search||'%' or coalesce(c.alert_id,'') ilike '%'||p_search||'%')
    )
    select coalesce(jsonb_agg(to_jsonb(row) order by row.updated_at desc,row.case_number desc),'[]'::jsonb)
    into result_items from (select * from scoped order by updated_at desc,case_number desc limit p_page_size offset (p_page-1)*p_page_size) row;
    return jsonb_build_object('items',result_items,'total',result_total,'page',p_page,'page_size',p_page_size);
end;
$$;

-- Phase 9 grants plus: transactions of cases the Auditor actively collaborates on.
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
    select c.transaction_id from public.case_participants p join public.audit_cases c on c.id=p.case_id
      join public.audit_team_memberships m on m.user_id=p.user_id and m.team_id=c.team_id
      join public.audit_teams t on t.id=m.team_id and t.is_active
      where p.user_id=p_actor and p.removed_at is null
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

-- Supervisor of the case team or Admin, on a case that has a team and is not closed.
create function public.case_participant_manager(p_actor uuid,p_case uuid)
returns public.audit_cases language plpgsql security definer set search_path='' as $$
declare actor public.user_profiles; case_row public.audit_cases;
begin
    select * into actor from public.user_profiles where id=p_actor and account_status='ACTIVE';
    if not found or actor.role not in ('SUPERVISOR','ADMIN') then raise exception 'Case collaborator management denied' using errcode='42501'; end if;
    select * into case_row from public.audit_cases where id=p_case for update;
    if not found then raise exception 'Case not found' using errcode='P0002'; end if;
    if not public.can_access_case(p_actor,p_case) then raise exception 'Case access denied' using errcode='42501'; end if;
    if case_row.status='CLOSED' then raise exception 'Closed case is read-only' using errcode='23505'; end if;
    if case_row.team_id is null then raise exception 'Case has no team' using errcode='42501'; end if;
    return case_row;
end; $$;

create function public.add_case_participant(p_actor uuid,p_case uuid,p_user uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.user_profiles; target public.user_profiles; case_row public.audit_cases; created public.case_participants;
begin
    select * into actor from public.user_profiles where id=p_actor for share;
    case_row:=public.case_participant_manager(p_actor,p_case);
    select * into target from public.user_profiles where id=p_user and role='AUDITOR' and account_status='ACTIVE' for share;
    if not found then raise exception 'Active Auditor required' using errcode='P0002'; end if;
    if not exists(select 1 from public.audit_team_memberships m join public.audit_teams t on t.id=m.team_id and t.is_active
        where m.user_id=p_user and m.team_id=case_row.team_id) then
        raise exception 'Collaborator must belong to the case team' using errcode='42501';
    end if;
    if case_row.assigned_to=p_user then raise exception 'Assignee is already on the case' using errcode='23505'; end if;
    begin
        insert into public.case_participants(case_id,user_id,added_by,added_by_role)
        values(p_case,p_user,p_actor,actor.role) returning * into created;
    exception when unique_violation then
        raise exception 'Collaborator already on the case' using errcode='23505';
    end;
    insert into public.case_activity(case_id,actor_id,actor_name,actor_role,action,details)
    values(p_case,p_actor,actor.name,actor.role,'CASE_PARTICIPANT_ADDED',jsonb_build_object('collaborator',target.name));
    insert into public.audit_events(actor_id,actor_name,actor_role,action,resource_type,resource_id,outcome,details)
    values(p_actor,actor.name,actor.role,'CASE_PARTICIPANT_ADDED','CASE',p_case::text,'SUCCESS',
        jsonb_build_object('user_id',p_user,'team_id',case_row.team_id));
    update public.audit_cases set updated_at=clock_timestamp() where id=p_case;
    perform public.enqueue_user_notification(p_user,'case-participant:'||created.id::text,'CASE_ASSIGNED',
        'Added to a case','You were added as a collaborator on CASE-'||lpad(case_row.case_number::text,6,'0')||'.','CASE',p_case::text,'NORMAL');
    return jsonb_build_object('id',created.id,'user_id',p_user,'name',target.name,'role',target.role,'added_at',created.added_at,
        'added_by',p_actor,'added_by_name',actor.name);
end; $$;

create function public.remove_case_participant(p_actor uuid,p_case uuid,p_user uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.user_profiles; case_row public.audit_cases; row_value public.case_participants; target_name text;
begin
    select * into actor from public.user_profiles where id=p_actor for share;
    case_row:=public.case_participant_manager(p_actor,p_case);
    select * into row_value from public.case_participants where case_id=p_case and user_id=p_user and removed_at is null for update;
    if not found then raise exception 'Collaborator not found' using errcode='P0002'; end if;
    update public.case_participants set removed_at=greatest(clock_timestamp(),row_value.added_at),removed_by=p_actor
        where id=row_value.id returning * into row_value;
    select name into target_name from public.user_profiles where id=p_user;
    insert into public.case_activity(case_id,actor_id,actor_name,actor_role,action,details)
    values(p_case,p_actor,actor.name,actor.role,'CASE_PARTICIPANT_REMOVED',jsonb_build_object('collaborator',target_name));
    insert into public.audit_events(actor_id,actor_name,actor_role,action,resource_type,resource_id,outcome,details)
    values(p_actor,actor.name,actor.role,'CASE_PARTICIPANT_REMOVED','CASE',p_case::text,'SUCCESS',
        jsonb_build_object('user_id',p_user,'team_id',case_row.team_id));
    update public.audit_cases set updated_at=clock_timestamp() where id=p_case;
    return jsonb_build_object('id',row_value.id,'user_id',p_user,'removed_at',row_value.removed_at);
end; $$;

-- Everyone who works on the case, for display. Readable by anyone with case access.
create function public.list_case_participants(p_actor uuid,p_case uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.user_profiles; case_row public.audit_cases; can_manage boolean;
begin
    if not public.can_access_case(p_actor,p_case) then raise exception 'Case access denied' using errcode='42501'; end if;
    select * into actor from public.user_profiles where id=p_actor;
    select * into case_row from public.audit_cases where id=p_case;
    can_manage:=actor.role in ('SUPERVISOR','ADMIN') and case_row.status<>'CLOSED' and case_row.team_id is not null;
    return jsonb_build_object(
        'can_manage',can_manage,
        'assignee',(select jsonb_build_object('id',u.id,'name',u.name,'role',u.role) from public.user_profiles u where u.id=case_row.assigned_to),
        'supervisor',(select jsonb_build_object('id',u.id,'name',u.name,'role',u.role) from public.audit_teams t
            join public.user_profiles u on u.id=t.supervisor_id where t.id=case_row.team_id and t.is_active),
        'collaborators',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'user_id',p.user_id,'name',u.name,'role',u.role,
                'added_at',p.added_at,'added_by_name',adder.name) order by p.added_at,p.id)
            from public.case_participants p join public.user_profiles u on u.id=p.user_id
            join public.user_profiles adder on adder.id=p.added_by
            where p.case_id=p_case and p.removed_at is null and public.is_case_collaborator(p.user_id,p_case)),'[]'::jsonb),
        'candidates',case when not can_manage then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'name',u.name) order by u.name,u.id)
            from public.audit_team_memberships m join public.user_profiles u on u.id=m.user_id
            where m.team_id=case_row.team_id and u.role='AUDITOR' and u.account_status='ACTIVE' and u.id<>case_row.assigned_to
              and not exists(select 1 from public.case_participants p where p.case_id=p_case and p.user_id=u.id and p.removed_at is null)),'[]'::jsonb) end);
end; $$;

-- Unchanged write path, plus a message notification to the other people on the case.
create or replace function public.add_case_comment(p_actor uuid,p_case uuid,p_message text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.user_profiles; case_row public.audit_cases; comment_row public.case_comments; recipient uuid;
begin
    select * into actor from public.user_profiles where id=p_actor and account_status='ACTIVE' for share;
    if not found then raise exception 'Active account required' using errcode='42501'; end if;
    if length(btrim(coalesce(p_message,''))) not between 1 and 4000 then raise exception 'Invalid case comment' using errcode='22023'; end if;
    select * into case_row from public.audit_cases where id=p_case for update;
    if not found then raise exception 'Case not found' using errcode='P0002'; end if;
    if not public.can_access_case(p_actor,p_case) then raise exception 'Case access denied' using errcode='42501'; end if;
    if case_row.status='CLOSED' then raise exception 'Closed case is read-only' using errcode='23505'; end if;
    insert into public.case_comments(case_id,author_id,author_name,author_role,message)
    values(p_case,p_actor,actor.name,actor.role,btrim(p_message)) returning * into comment_row;
    insert into public.case_activity(case_id,actor_id,actor_name,actor_role,action,details)
    values(p_case,p_actor,actor.name,actor.role,'CASE_COMMENT_ADDED',jsonb_build_object('comment_id',comment_row.id));
    insert into public.audit_events(actor_id,actor_name,actor_role,action,resource_type,resource_id,outcome,details)
    values(p_actor,actor.name,actor.role,'CASE_COMMENT_ADDED','CASE',p_case::text,'SUCCESS',jsonb_build_object('comment_id',comment_row.id));
    for recipient in
        select x.id from (
            select case_row.assigned_to as id
            union select p.user_id from public.case_participants p where p.case_id=p_case and p.removed_at is null
            union select t.supervisor_id from public.audit_teams t where t.id=case_row.team_id and t.is_active
        ) x where x.id is not null and x.id<>p_actor and public.can_access_case(x.id,p_case)
    loop
        perform public.enqueue_user_notification(recipient,'case-comment:'||comment_row.id::text||':'||recipient::text,
            'CASE_COMMENT_ADDED','New case message',
            actor.name||' posted on CASE-'||lpad(case_row.case_number::text,6,'0')||'.','CASE',p_case::text,'NORMAL');
    end loop;
    return to_jsonb(comment_row);
end;
$$;

-- Assignment notices: a MEDIUM/HIGH active-dataset alert reaches its assignee as
-- the risk-alert notification so the prominent warning appears for that person.
create or replace function public.notify_alert_assignment()
returns trigger language plpgsql security definer set search_path='' as $$
declare recipient uuid; notification_type text; notification_title text; notification_message text;
    notification_priority text:='NORMAL'; alert_severity text;
begin
    if new.action='UNASSIGNED' then return new; end if;
    notification_type:=case when new.action='REASSIGNED' then 'ALERT_REASSIGNED' else 'ALERT_ASSIGNED' end;
    notification_title:=case when new.action='REASSIGNED' then 'Alert reassigned' else 'Alert assigned' end;
    notification_message:='Alert '||new.alert_id||' was assigned to you.';
    if new.assignee_id is not null then
        select a.severity into alert_severity from public.alerts a
            where a.id=new.alert_id and a.status='ACTIVE' and a.severity in ('MEDIUM','HIGH')
              and not exists(select 1 from public.transactions t where t.id=a.transaction_id and t.dataset_id<>public.primary_dataset_id());
        if alert_severity='HIGH' then
            notification_type:='HIGH_RISK_ALERT'; notification_title:='High-risk alert assigned to you';
            notification_message:='A high-risk transaction was assigned to you for priority review.'; notification_priority:='HIGH';
        elsif alert_severity='MEDIUM' then
            notification_type:='MEDIUM_RISK_ALERT'; notification_title:='Medium-risk alert assigned to you';
            notification_message:='A medium-risk transaction was assigned to you for review.';
        end if;
        perform public.enqueue_user_notification(new.assignee_id,
            'assignment:'||new.id::text||':'||new.assignee_id::text,notification_type,notification_title,
            notification_message,'ALERT',new.alert_id,notification_priority);
    end if;
    notification_type:=case when new.action='REASSIGNED' then 'ALERT_REASSIGNED' else 'ALERT_ASSIGNED' end;
    notification_title:=case when new.action='REASSIGNED' then 'Alert reassigned' else 'Alert assigned' end;
    for recipient in
        select t.supervisor_id from public.audit_teams t
        join public.user_profiles u on u.id=t.supervisor_id and u.account_status='ACTIVE'
        where t.id=new.team_id and t.is_active
    loop
        perform public.enqueue_user_notification(recipient,
            'assignment:'||new.id::text||':'||recipient::text,notification_type,notification_title,
            'Alert '||new.alert_id||' was assigned within your team.','ALERT',new.alert_id,'NORMAL');
    end loop;
    return new;
end;
$$;

-- New MEDIUM/HIGH alerts: Admins and Supervisors as before, plus Auditors whose
-- active scope already grants the alert's transaction (resource = TRANSACTION).
create or replace function public.notify_high_risk_alert()
returns trigger language plpgsql security definer set search_path='' as $$
declare recipient uuid; notification_type text; notification_title text; notification_message text; notification_priority text;
    tx public.transactions;
begin
    if exists (select 1 from public.transactions t where t.id=new.transaction_id
      and t.dataset_id<>public.primary_dataset_id()) then return new; end if;
    if new.severity not in ('MEDIUM','HIGH') then return new; end if;
    if new.severity='HIGH' then
        notification_type:='HIGH_RISK_ALERT'; notification_title:='High-risk alert created';
        notification_message:='A high-risk transaction requires priority review.'; notification_priority:='HIGH';
    else
        notification_type:='MEDIUM_RISK_ALERT'; notification_title:='Medium-risk alert created';
        notification_message:='A medium-risk transaction is available for review.'; notification_priority:='NORMAL';
    end if;
    for recipient in select id from public.user_profiles where account_status='ACTIVE' and role in ('ADMIN','SUPERVISOR') loop
        perform public.enqueue_user_notification(recipient,'alert-created:'||new.id::text||':'||recipient::text,
            notification_type,notification_title,notification_message,'ALERT',new.id::text,notification_priority);
    end loop;
    select * into tx from public.transactions where id=new.transaction_id;
    if found then
        for recipient in
            select distinct s.auditor_id from public.audit_scope_assignments s
            join public.user_profiles u on u.id=s.auditor_id and u.role='AUDITOR' and u.account_status='ACTIVE'
            left join public.approved_vendors v on v.id=s.vendor_ref
            where s.revoked_at is null and (
                (s.scope_type='TRANSACTION' and s.transaction_id=tx.id)
                or (s.scope_type='VENDOR' and v.dataset_id=tx.dataset_id and (
                    (v.vendor_id is not null and tx.vendor_id=v.vendor_id)
                    or (v.vendor_id is null and lower(btrim(tx.vendor_name))=lower(btrim(v.vendor_name)))))
                or (s.scope_type='CATEGORY' and s.category_dataset_id=tx.dataset_id and s.category=tx.category))
        loop
            perform public.enqueue_user_notification(recipient,'alert-scope:'||new.id::text||':'||recipient::text,
                notification_type,
                case when new.severity='HIGH' then 'High-risk alert in your audit scope' else 'Medium-risk alert in your audit scope' end,
                case when new.severity='HIGH' then 'A high-risk transaction in your assigned scope requires priority review.'
                     else 'A medium-risk transaction in your assigned scope requires review.' end,
                'TRANSACTION',tx.id,notification_priority);
        end loop;
    end if;
    return new;
end;
$$;

revoke all on function public.is_case_collaborator(uuid,uuid),public.case_participant_manager(uuid,uuid),
    public.add_case_participant(uuid,uuid,uuid),public.remove_case_participant(uuid,uuid,uuid),
    public.list_case_participants(uuid,uuid) from public,anon,authenticated;
grant execute on function public.is_case_collaborator(uuid,uuid),public.add_case_participant(uuid,uuid,uuid),
    public.remove_case_participant(uuid,uuid,uuid),public.list_case_participants(uuid,uuid) to service_role;
revoke all on function public.can_access_case(uuid,uuid),public.list_cases(uuid,integer,integer,text,text,text),
    public.add_case_comment(uuid,uuid,text),public.auditor_transaction_ids(uuid) from public,anon,authenticated;
grant execute on function public.can_access_case(uuid,uuid),public.list_cases(uuid,integer,integer,text,text,text),
    public.add_case_comment(uuid,uuid,text),public.auditor_transaction_ids(uuid) to service_role;
revoke all on function public.notify_alert_assignment(),public.notify_high_risk_alert() from public,anon,authenticated;
notify pgrst, 'reload schema';
commit;
