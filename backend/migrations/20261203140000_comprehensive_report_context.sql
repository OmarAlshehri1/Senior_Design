-- Additive read-only reporting context. No financial/workflow rows are changed.
-- Fail closed on schema drift; preserve each existing function's authorization.
do $context$
declare signature text; definition text; pair text[];
begin
    foreach signature in array array[
      'public.get_business_report_source(uuid,timestamptz)',
      'public.get_business_report_range_source(uuid,timestamptz,timestamptz)'] loop
        definition:=pg_get_functiondef(signature::regprocedure);
        foreach pair slice 1 in array array[
          array['owner.name as assigned_auditor,',
            'owner.name as assigned_auditor, owner.id as assigned_auditor_id, owner.role as assigned_auditor_role,
             (select name from public.audit_teams where id=assignment.team_id) as team_name,
             (select u.name from public.audit_teams g join public.user_profiles u on u.id=g.supervisor_id where g.id=assignment.team_id) as supervisor_name,'],
          array['select r.action,r.actor_name from public.review_records r',
            'select r.action,r.actor_name,r.actor_id,r.actor_role from public.review_records r'],
          array['null::text as review_outcome',
            'case when a.status=''REVIEWED'' and decision.action=''REVIEWED'' then decision.actor_id end as reviewer_id,
             case when a.status=''REVIEWED'' and decision.action=''REVIEWED'' then decision.actor_role end as reviewer_role,
             null::text as review_outcome'],
          array['owner.name as assigned_auditor
        from public.audit_cases',
            'owner.name as assigned_auditor, owner.id as assigned_auditor_id, owner.role as assigned_auditor_role,
             (select name from public.audit_teams where id=c.team_id) as team_name,
             (select u.name from public.audit_teams g join public.user_profiles u on u.id=g.supervisor_id where g.id=c.team_id) as supervisor_name
        from public.audit_cases']
        ] loop
            if position(pair[1] in definition)=0 then raise exception 'Reporting context prerequisite changed: %',signature; end if;
            definition:=replace(definition,pair[1],pair[2]);
        end loop;
        execute definition;
    end loop;
end;
$context$;

do $feed$
declare definition text; pair text[];
begin
    definition:=pg_get_functiondef('public.read_feed_detail_report(uuid,text,timestamptz,timestamptz,uuid)'::regprocedure);
    foreach pair slice 1 in array array[
      array['t.id,t.record_id,t.canonical->>''vendor_name'' as vendor_name,t.received_at',
        't.id,t.record_id,t.canonical->>''vendor_name'' as vendor_name,t.transaction_timestamp,t.received_at'],
      array['select id,record_id,vendor_name,category,received_at,amount::text as amount,currency,job_status,',
        'select id,record_id,vendor_name,category,transaction_timestamp,received_at,amount::text as amount,currency,job_status,
         (select jsonb_agg(jsonb_build_object(''rule_key'',v->>''rule_key'',''status'',v->>''status'')) from jsonb_array_elements(bundle->''rule_results'') v) as rule_results,
         (select jsonb_build_object(''reviewer_id'',h.actor_id,''reviewer_name'',h.actor_name,''reviewer_role'',h.actor_role,''reviewed_at'',h.created_at)
          from public.feed_exception_events h where h.transaction_id=population.id and h.action=''CLOSE'' and h.version<=population.version and population.review_status=''CLOSED'' order by h.version desc limit 1) as completion,'],
      array['from population where failed order by received_at desc,id desc limit 50000',
        'from population where failed or bundle->>''risk_level'' in (''MEDIUM'',''HIGH'') order by received_at desc,id desc limit 50000'],
      array['count(*) filter(where failed)>50000',
        'count(*) filter(where failed or bundle->>''risk_level'' in (''MEDIUM'',''HIGH''))>50000'],
      array['''eligible_findings'',(select count(*) filter(where failed) from population)',
        '''eligible_findings'',(select count(*) filter(where failed or bundle->>''risk_level'' in (''MEDIUM'',''HIGH'')) from population)'],
      array['''counts'',(select jsonb_build_object(',
        '''average_risk_score'',(select round(avg((bundle->>''risk_score'')::numeric),2)::text from population),
         ''risk_distribution'',(select jsonb_build_object(''LOW'',count(*) filter(where bundle->>''risk_level''=''LOW''),''MEDIUM'',count(*) filter(where bundle->>''risk_level''=''MEDIUM''),''HIGH'',count(*) filter(where bundle->>''risk_level''=''HIGH'')) from population),
         ''evaluated_transactions'',(select count(*) from population p where exists(select 1 from jsonb_array_elements(p.bundle->''rule_results'') v where v->>''status'' in (''PASSED'',''FAILED''))),
         ''risk_trend'',coalesce((select jsonb_agg(to_jsonb(g) order by g.date) from (
           select (transaction_timestamp at time zone ''Asia/Riyadh'')::date::text as date,
           round(avg((bundle->>''risk_score'')::numeric),2)::text as average_risk_score,count(*) as transactions
           from population where transaction_timestamp is not null and bundle->>''risk_score'' is not null
           group by (transaction_timestamp at time zone ''Asia/Riyadh'')::date) g),''[]''::jsonb),
         ''counts'',(select jsonb_build_object(']
    ] loop
        if position(pair[1] in definition)=0 then raise exception 'Uploaded detail prerequisite changed'; end if;
        definition:=replace(definition,pair[1],pair[2]);
    end loop;
    execute definition;
end;
$feed$;
revoke all on function public.get_business_report_source(uuid,timestamptz),
    public.get_business_report_range_source(uuid,timestamptz,timestamptz),
    public.read_feed_detail_report(uuid,text,timestamptz,timestamptz,uuid) from public,anon,authenticated;
grant execute on function public.get_business_report_source(uuid,timestamptz),
    public.get_business_report_range_source(uuid,timestamptz,timestamptz),
    public.read_feed_detail_report(uuid,text,timestamptz,timestamptz,uuid) to service_role;
notify pgrst,'reload schema';
