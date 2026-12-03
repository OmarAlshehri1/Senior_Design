-- Refresh derived planner statistics after large imports so validation workers
-- do not reuse a nested-loop plan compiled against an empty intake queue.
-- CREATE OR REPLACE retains the existing owner and service-only execute grants.
create or replace function public.confirm_company_import(p_actor uuid,p_source text,p_id uuid,p_revision text,p_profile text default null)
returns jsonb language plpgsql security definer set search_path='' set statement_timeout='50s' as $$
declare b public.company_import_batches; s public.ingestion_sources; mapping_version text;
    saved jsonb:='[]'::jsonb; inserted integer:=0; reused integer:=0;
    stats_lock_timeout text;
begin
    perform public.require_company_import_source(p_actor,p_source);
    -- Serialize with producer writes, then with other confirmations for this batch.
    select * into s from public.ingestion_sources where id=p_source for update;
    if not s.active or not s.audit_enabled then raise exception 'FORBIDDEN' using errcode='42501'; end if;
    select * into b from public.company_import_batches where id=p_id and source_id=p_source and actor_id=p_actor for update;
    if not found then raise exception 'NOT_FOUND' using errcode='P0002'; end if;
    if b.preview is null or b.preview->>'revision' is distinct from p_revision then
        raise exception 'PREVIEW_CHANGED' using errcode='22023';
    end if;
    if b.confirmed_at is not null then return b.receipts; end if;
    if b.expires_at<=clock_timestamp() or (b.preview->'counts'->>'REJECTED')::integer<>0 then
        raise exception 'IMPORT_NOT_READY' using errcode='22023';
    end if;
    if p_profile is not null and (length(trim(p_profile)) not between 1 and 80) then
        raise exception 'INVALID_PROFILE' using errcode='22023';
    end if;
    mapping_version:='upload-'||p_revision;
    insert into public.ingestion_mappings(source_id,version,configuration)
        values(p_source,mapping_version,b.preview->'mapping') on conflict do nothing;
    if not exists(select 1 from public.ingestion_mappings where source_id=p_source and version=mapping_version
        and configuration=b.preview->'mapping') then raise exception 'MAPPING_CONFLICT' using errcode='23505'; end if;
    if exists(select 1 from jsonb_array_elements(b.preview->'rows') x
        join public.ingestion_receipts r on r.source_id=p_source and r.record_id=x.value->>'record_id'
        left join public.ingestion_mappings m on m.source_id=r.source_id and m.version=r.mapping_version
        where r.envelope->'original_record' is distinct from x.value->'original_record'
           or m.configuration is distinct from b.preview->'mapping') then
        raise exception 'IMPORT_CONFLICT' using errcode='23505';
    end if;
    -- Bulk insertion avoids per-row RPC/SQL loops and repeated growing JSON arrays.
    -- Receipts and jobs remain one transaction, protected by the same source lock.
    with envelopes as materialized (
        select (x.value->>'row')::integer as file_row,
            jsonb_build_object('schema_version','1.0','source_id',p_source,
                'event_id','upload:'||encode(sha256(convert_to(x.value->>'record_id','UTF8')),'hex'),
                'record_id',x.value->>'record_id','event_type','transaction.created',
                'original_record',x.value->'original_record') as env
        from jsonb_array_elements(b.preview->'rows') x
    ), new_receipts as (
        insert into public.ingestion_receipts(source_id,organization_id,event_id,record_id,
            schema_version,event_type,mapping_version,fingerprint,original_payload,envelope)
        select p_source,s.organization_id,env->>'event_id',env->>'record_id','1.0','transaction.created',
            mapping_version,encode(sha256(convert_to(env::text,'UTF8')),'hex'),env::text,env
        from envelopes order by file_row
        on conflict(source_id,record_id) do nothing returning id,received_at
    )
    insert into public.ingestion_jobs(receipt_id,created_at,available_at)
        select id,received_at,received_at from new_receipts;
    get diagnostics inserted = row_count;
    select coalesce(jsonb_agg(jsonb_build_object('row',x.value->'row','receipt_id',r.id)
        order by (x.value->>'row')::integer),'[]'::jsonb) into saved
    from jsonb_array_elements(b.preview->'rows') x
    join public.ingestion_receipts r on r.source_id=p_source and r.record_id=x.value->>'record_id';
    reused:=jsonb_array_length(b.preview->'rows')-inserted;
    if p_profile is not null then
        insert into public.company_import_profiles(source_id,name,mapping,identity_column,saved_by)
        values(p_source,trim(p_profile),b.preview->'mapping',b.preview->>'identity_column',p_actor)
        on conflict(source_id,name) do update set mapping=excluded.mapping,identity_column=excluded.identity_column,
            saved_by=excluded.saved_by,saved_at=clock_timestamp();
    end if;
    update public.company_import_batches set confirmed_at=clock_timestamp(),
        receipts=jsonb_build_object('inserted',inserted,'duplicates',reused,'items',saved) where id=p_id;
    insert into public.audit_events(actor_id,actor_name,actor_role,action,resource_type,resource_id,outcome,details)
        values(p_actor,(select name from public.user_profiles where id=p_actor),'ADMIN','TRANSACTIONS_IMPORTED','IMPORT',p_id::text,'SUCCESS',
            jsonb_build_object('source_id',p_source,'inserted',inserted,'duplicates',reused));
    -- A worker may have cached an empty-queue plan before this bulk insert.
    -- Refresh planner metadata once per large new batch, before workers wake.
    -- This does not change receipts, financial evidence, decisions or leases.
    if inserted >= 1000 then
        stats_lock_timeout:=current_setting('lock_timeout');
        begin
            perform set_config('lock_timeout','2s',true);
            analyze public.ingestion_sources;
            analyze public.ingestion_receipts;
            analyze public.ingestion_jobs;
        exception when lock_not_available then
            -- Another maintenance operation must not reject an otherwise valid import.
            null;
        end;
        perform set_config('lock_timeout',stats_lock_timeout,true);
    end if;
    return jsonb_build_object('inserted',inserted,'duplicates',reused,'items',saved);
end;
$$;

notify pgrst, 'reload schema';
