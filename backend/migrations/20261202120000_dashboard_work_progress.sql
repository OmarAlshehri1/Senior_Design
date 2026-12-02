-- Dashboard: audit work progress (read-only aggregate).
--
-- Replaces the Dashboard "Risk by transaction size" card with role-aware
-- progress. Two existing work populations are reported separately and never
-- combined:
--   * Alert reviews: application_alerts (the active dataset, the same population
--     as the Alerts page and get_alert_filter_options) joined to their current
--     alert_assignments row. An assigned alert is "in review" while the alert is
--     ACTIVE and "reviewed" once the alert is REVIEWED.
--   * Cases: audit_cases with their real workflow statuses. A case is overdue
--     when it is not CLOSED, its SLA is not COMPLETED, and the SLA is OVERDUE or
--     its due time has passed (same rule as the Cases page SLA presentation).
--
-- Scope (same boundaries as list_cases / get_alert_filter_options / get_team_activity):
--   ADMIN       organization: every alert and case.
--   SUPERVISOR  the actor's single active team: assignments and cases of that
--               team, plus one row per active team member.
--   AUDITOR     only alerts assigned to the actor and cases assigned to the actor.
-- This function writes nothing.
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
    with alert_scope as materialized (
        select a.status, aa.assignee_id, (aa.status='ASSIGNED') as assigned
        from public.application_alerts a
        left join public.alert_assignments aa on aa.alert_id=a.id
        where actor.role='ADMIN'
            or (actor.role='SUPERVISOR' and aa.status='ASSIGNED' and aa.team_id=team.id)
            or (actor.role='AUDITOR' and aa.status='ASSIGNED' and aa.assignee_id=p_actor)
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
                then (select count(*) from alert_scope where status='ACTIVE' and assigned is not true) end,
            'in_review', (select count(*) from alert_scope where status='ACTIVE' and assigned),
            'reviewed', (select count(*) from alert_scope where status='REVIEWED'),
            'assigned', (select count(*) from alert_scope where assigned)),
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
                (select count(*) from alert_scope s where s.assignee_id=mb.user_id) as assigned,
                (select count(*) from alert_scope s where s.assignee_id=mb.user_id and s.status='REVIEWED') as reviewed,
                (select count(*) from alert_scope s where s.assignee_id=mb.user_id and s.status='ACTIVE') as remaining,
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
