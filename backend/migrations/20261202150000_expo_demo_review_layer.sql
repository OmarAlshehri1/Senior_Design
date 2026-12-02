-- EXPO demonstration review layer (reversible, isolated).
--
-- Purpose: show audit-workflow progress at the EXPO using the EXISTING alerts,
-- without creating transactions and without touching any genuine audit state.
--
-- Isolation
--   * Demonstration states live ONLY in public.expo_demo_alert_reviews. The
--     alerts table, alert_assignments, review_records, audit_events and every
--     alert workflow RPC are unchanged and never read this table, so the Alerts
--     page, alert queues, review history and transaction visibility stay genuine.
--   * Every row is attributed to one of the 20 EXPO demonstration accounts
--     (auth.users marker expo_seed = 'EXPO-2026-12') in that account's own team.
--   * A row only applies while the alert is ACTIVE and has NO genuine assignment
--     row. Any genuine assignment or review takes precedence automatically.
--   * get_dashboard_work_progress reports demonstration counts separately
--     (alerts.demo_reviewed / alerts.demo_in_review, members[].demo_reviewed) in
--     addition to the combined totals the Dashboard draws.
--
-- Reversal: delete from public.expo_demo_alert_reviews where batch = '<batch>';
-- (or drop the table and re-apply 20261202120000 to restore the function).
begin;

create table public.expo_demo_alert_reviews (
    alert_id text primary key references public.alerts(id) on delete cascade,
    status text not null check (status in ('IN_REVIEW', 'REVIEWED')),
    assignee_id uuid not null references public.user_profiles(id) on delete restrict,
    team_id uuid not null references public.audit_teams(id) on delete restrict,
    batch text not null check (batch like 'EXPO-%' and length(batch) <= 60),
    created_at timestamptz not null default clock_timestamp()
);
create index expo_demo_alert_reviews_team_idx on public.expo_demo_alert_reviews(team_id, assignee_id);
comment on table public.expo_demo_alert_reviews is
    'EXPO demonstration review states. NOT human review decisions. Read only by get_dashboard_work_progress; never by alert workflows.';

-- Rows may reference only EXPO demonstration accounts acting within their own team.
create function public.guard_expo_demo_alert_review()
returns trigger language plpgsql set search_path='' as $$
begin
    if not exists (select 1 from auth.users u where u.id=new.assignee_id and u.raw_user_meta_data->>'expo_seed'='EXPO-2026-12') then
        raise exception 'Demonstration reviews may only be attributed to EXPO demonstration accounts' using errcode='42501';
    end if;
    if not exists (
        select 1 from public.audit_teams t where t.id=new.team_id and t.is_active and (
            t.supervisor_id=new.assignee_id
            or exists (select 1 from public.audit_team_memberships m where m.team_id=t.id and m.user_id=new.assignee_id))
    ) then
        raise exception 'Demonstration reviewer must belong to the team' using errcode='42501';
    end if;
    return new;
end; $$;
create trigger expo_demo_alert_review_guard before insert or update on public.expo_demo_alert_reviews
    for each row execute function public.guard_expo_demo_alert_review();

alter table public.expo_demo_alert_reviews enable row level security;
revoke all on table public.expo_demo_alert_reviews from public, anon, authenticated;
grant select on table public.expo_demo_alert_reviews to service_role;
revoke all on function public.guard_expo_demo_alert_review() from public, anon, authenticated;

-- Same contract as 20261202120000, with the demonstration layer applied where no
-- genuine assignment exists, and demonstration counts reported separately.
create or replace function public.get_dashboard_work_progress(p_actor uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.user_profiles; team public.audit_teams; result jsonb;
begin
    select * into actor from public.user_profiles where id=p_actor and account_status='ACTIVE';
    if not found or actor.role not in ('ADMIN','SUPERVISOR','AUDITOR') then
        raise exception 'Work progress unavailable' using errcode='42501';
    end if;
    if actor.role='SUPERVISOR' then
        select * into team from public.audit_teams where supervisor_id=p_actor and is_active;
        if not found then raise exception 'Supervisor team not configured' using errcode='42501'; end if;
    end if;
    with effective as materialized (
        select
            case when aa.alert_id is null and a.status='ACTIVE' and d.alert_id is not null
                 then case d.status when 'REVIEWED' then 'REVIEWED' else 'ACTIVE' end
                 else a.status end as status,
            case when aa.alert_id is not null then aa.assignee_id
                 when a.status='ACTIVE' then d.assignee_id end as assignee_id,
            case when aa.alert_id is not null then aa.team_id
                 when a.status='ACTIVE' then d.team_id end as team_id,
            coalesce(aa.status='ASSIGNED', false)
                or (aa.alert_id is null and a.status='ACTIVE' and d.alert_id is not null) as assigned,
            (aa.alert_id is null and a.status='ACTIVE' and d.alert_id is not null) as demo
        from public.application_alerts a
        left join public.alert_assignments aa on aa.alert_id=a.id
        left join public.expo_demo_alert_reviews d on d.alert_id=a.id
    ), alert_scope as materialized (
        select * from effective e
        where actor.role='ADMIN'
            or (actor.role='SUPERVISOR' and e.assigned and e.team_id=team.id)
            or (actor.role='AUDITOR' and e.assigned and e.assignee_id=p_actor)
    ), case_scope as materialized (
        select c.status, c.assigned_to,
            (c.status<>'CLOSED' and c.sla_status<>'COMPLETED'
                and (c.sla_status='OVERDUE' or c.sla_due_at<clock_timestamp())) as overdue
        from public.audit_cases c
        where actor.role='ADMIN'
            or (actor.role='SUPERVISOR' and c.team_id=team.id)
            or (actor.role='AUDITOR' and c.assigned_to=p_actor)
    ), members as (
        select u.id as user_id, u.name, u.role from public.user_profiles u
            where actor.role='SUPERVISOR' and u.id=team.supervisor_id and u.account_status='ACTIVE'
        union
        select u.id, u.name, u.role from public.audit_team_memberships m
            join public.user_profiles u on u.id=m.user_id and u.account_status='ACTIVE'
            where actor.role='SUPERVISOR' and m.team_id=team.id
    )
    select jsonb_build_object(
        'scope', case actor.role when 'ADMIN' then 'ORGANIZATION' when 'SUPERVISOR' then 'TEAM' else 'OWN' end,
        'team', case when actor.role='SUPERVISOR' then jsonb_build_object('id',team.id,'name',team.name) end,
        'alerts', jsonb_build_object(
            'unassigned', case when actor.role='ADMIN'
                then (select count(*) from alert_scope where status='ACTIVE' and not assigned) end,
            'in_review', (select count(*) from alert_scope where status='ACTIVE' and assigned),
            'reviewed', (select count(*) from alert_scope where status='REVIEWED'),
            'assigned', (select count(*) from alert_scope where assigned),
            'demo_in_review', (select count(*) from alert_scope where demo and status='ACTIVE'),
            'demo_reviewed', (select count(*) from alert_scope where demo and status='REVIEWED')),
        'cases', (select jsonb_build_object(
            'total', count(*),
            'open', count(*) filter (where status='OPEN'),
            'investigating', count(*) filter (where status='INVESTIGATING'),
            'escalated', count(*) filter (where status='ESCALATED'),
            'resolved', count(*) filter (where status='RESOLVED'),
            'resolution_requested', count(*) filter (where status='RESOLUTION_REQUESTED'),
            'closed', count(*) filter (where status='CLOSED'),
            'overdue', count(*) filter (where overdue)) from case_scope),
        'members', coalesce((select jsonb_agg(row_to_json(m) order by m.remaining desc, m.assigned desc, m.name, m.user_id) from (
            select mb.user_id, mb.name, mb.role,
                (select count(*) from alert_scope s where s.assigned and s.assignee_id=mb.user_id) as assigned,
                (select count(*) from alert_scope s where s.assigned and s.assignee_id=mb.user_id and s.status='REVIEWED') as reviewed,
                (select count(*) from alert_scope s where s.assigned and s.assignee_id=mb.user_id and s.status='ACTIVE') as remaining,
                (select count(*) from alert_scope s where s.demo and s.assignee_id=mb.user_id and s.status='REVIEWED') as demo_reviewed,
                (select count(*) from case_scope c where c.assigned_to=mb.user_id and c.status<>'CLOSED') as open_cases,
                (select count(*) from case_scope c where c.assigned_to=mb.user_id and c.status='CLOSED') as closed_cases,
                (select count(*) from case_scope c where c.assigned_to=mb.user_id and c.overdue) as overdue_cases
            from members mb) m), '[]'::jsonb),
        'generated_at', clock_timestamp())
    into result;
    return result;
end;
$$;

revoke all on function public.get_dashboard_work_progress(uuid) from public, anon, authenticated;
grant execute on function public.get_dashboard_work_progress(uuid) to service_role;

commit;
