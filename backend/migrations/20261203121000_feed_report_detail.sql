-- Separate export query from the lightweight 100-row preview. Derive from the
-- current definition to retain effective assessment revisions and source/team scope.
-- Only failed transactions enter the detail schedule; aggregate counts stay complete.
do $export$
declare definition text;
begin
    definition:=pg_get_functiondef('public.read_feed_summary_report(uuid,text,timestamptz,timestamptz,uuid)'::regprocedure);
    if position('from population order by received_at desc,id desc limit 100' in definition)=0
       or position('public.feed_effective_audit_results' in definition)=0 then
        raise exception 'Expected current summary projection missing';
    end if;
    definition:=replace(definition,'read_feed_summary_report(', 'read_feed_detail_report(');
    definition:=replace(definition,'t.id,t.record_id,t.received_at',
        't.id,t.record_id,t.canonical->>''vendor_name'' as vendor_name,t.received_at');
    definition:=replace(definition,'select id,record_id,category,received_at,amount::text as amount,currency,job_status,',
        'select id,record_id,vendor_name,category,received_at,amount::text as amount,currency,job_status,
            bundle->>''risk_score'' as risk_score,bundle->>''risk_level'' as risk_level,
            (select string_agg(replace(v->>''rule_key'',''_'','' ''), '', '') from jsonb_array_elements(bundle->''rule_results'') v where v->>''status''=''FAILED'') as failed_controls,
            (select name from public.audit_teams where id=population.team_id) as assigned_team,');
    definition:=replace(definition,'from population order by received_at desc,id desc limit 100',
        'from population where failed order by received_at desc,id desc limit 50000');
    definition:=replace(definition,'''schedule_limit'',100,''schedule_truncated'',(select count(*)>100 from population)',
        '''schedule_limit'',50000,''eligible_findings'',(select count(*) filter(where failed) from population),
         ''schedule_truncated'',(select count(*) filter(where failed)>50000 from population)');
    definition:=replace(definition,'return result;',
        'if (result->>''schedule_truncated'')::boolean then
            raise exception ''Detailed export exceeds 50000 findings; select a smaller period'' using errcode=''22023'';
         end if; return result;');
    execute definition;
end;
$export$;
revoke all on function public.read_feed_detail_report(uuid,text,timestamptz,timestamptz,uuid) from public,anon,authenticated;
grant execute on function public.read_feed_detail_report(uuid,text,timestamptz,timestamptz,uuid) to service_role;
notify pgrst,'reload schema';
