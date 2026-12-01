-- Dashboard: risk by transaction size (read-only aggregate).
--
-- Groups the active dataset's payments into fixed amount bands and counts the
-- saved risk level of each payment. Bulk (sealed) rows use their persisted
-- primary_risk_scaled; application-created rows use their latest saved
-- transaction_risk_scores row. Thresholds match app/services/risk_scoring.py
-- (<50 LOW, <75 MEDIUM, otherwise HIGH). Only the dataset currency is banded;
-- other currencies are counted separately and never combined.
--
-- Organization-level view: Admin and Supervisor only (the same population as
-- get_dashboard_summary for those roles). Auditors receive 42501.
-- This function writes nothing.
create or replace function public.get_dashboard_amount_bands(p_actor uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.user_profiles; d public.primary_datasets; result jsonb;
begin
    select * into actor from public.user_profiles where id=p_actor and account_status='ACTIVE';
    if not found or actor.role not in ('ADMIN','SUPERVISOR') then
        raise exception 'Organization analytics unavailable' using errcode='42501';
    end if;
    select * into d from public.primary_datasets where id=public.primary_dataset_id();
    with bands(ordinal,lower_bound,upper_bound) as (values
        (0,0::numeric,1000::numeric),(1,1000,5000),(2,5000,10000),(3,10000,50000),(4,50000,100000),(5,100000,null)),
    latest as materialized (
        select distinct on (r.transaction_id) r.transaction_id, r.risk_level
        from public.transaction_risk_scores r join public.application_transactions t on t.id=r.transaction_id
        where t.primary_rule_mask is null
        order by r.transaction_id, r.calculated_at desc, r.id desc),
    scoped as materialized (
        select t.amount, t.currency,
            case when t.primary_rule_mask is not null then
                case when t.primary_risk_scaled is null then null
                     when t.primary_risk_scaled>=7500 then 'HIGH'
                     when t.primary_risk_scaled>=5000 then 'MEDIUM' else 'LOW' end
            else l.risk_level end risk_level
        from public.application_transactions t left join latest l on l.transaction_id=t.id
        where t.amount is not null and t.amount>=0),
    in_currency as (select * from scoped where d.currency is null or currency is not distinct from d.currency),
    counted as (
        select b.ordinal, b.lower_bound, b.upper_bound,
            count(s.amount) transactions, coalesce(sum(s.amount),0) total_amount,
            count(*) filter (where s.risk_level='LOW') low,
            count(*) filter (where s.risk_level='MEDIUM') medium,
            count(*) filter (where s.risk_level='HIGH') high,
            count(*) filter (where s.amount is not null and s.risk_level is null) unscored
        from bands b left join in_currency s
          on s.amount>=b.lower_bound and (b.upper_bound is null or s.amount<b.upper_bound)
        group by b.ordinal, b.lower_bound, b.upper_bound)
    select jsonb_build_object(
        'currency', d.currency,
        'excluded_other_currency', (select count(*) from scoped) - (select count(*) from in_currency),
        'generated_at', clock_timestamp(),
        'bands', coalesce((select jsonb_agg(jsonb_build_object(
            'lower', c.lower_bound, 'upper', c.upper_bound, 'transactions', c.transactions,
            'total_amount', c.total_amount, 'low', c.low, 'medium', c.medium, 'high', c.high,
            'unscored', c.unscored) order by c.ordinal) from counted c), '[]'::jsonb))
      into result;
    return result;
end; $$;

revoke all on function public.get_dashboard_amount_bands(uuid) from public, anon, authenticated;
grant execute on function public.get_dashboard_amount_bands(uuid) to service_role;
