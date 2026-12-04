-- Run after creating the Pantry tables and pantry-receipts bucket.
-- The trip ID is supplied by the client so retrying an uncertain response is safe.
create or replace function public.pantry_finish_trip(
    p_trip_id uuid,
    p_list_id uuid,
    p_item_ids uuid[],
    p_total numeric,
    p_receipt_path text,
    p_items jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_user uuid := auth.uid();
    v_list_name text;
    v_count integer;
    v_row jsonb;
begin
    if v_user is null then raise exception 'Sign in to save a trip'; end if;
    if p_trip_id is null or p_list_id is null then raise exception 'Missing trip or list'; end if;

    -- Lock the list before checking the trip ID to serialize retries.
    select name into v_list_name from public.pantry_lists
      where id = p_list_id and user_id = v_user for update;
    if not found then raise exception 'List not found'; end if;
    if exists (select 1 from public.pantry_trips where id = p_trip_id and user_id = v_user) then
        return p_trip_id;
    end if;

    if p_total is not null and (p_total < 0 or p_total > 9999999999.99 or p_total = 'NaN'::numeric) then
        raise exception 'Invalid total';
    end if;
    if p_item_ids is null or cardinality(p_item_ids) = 0 then
        raise exception 'Check at least one item before saving';
    end if;
    if p_receipt_path is not null and (
        split_part(p_receipt_path, '/', 1) <> v_user::text
        or split_part(p_receipt_path, '/', 2) <> p_trip_id::text
        or split_part(p_receipt_path, '/', 3) = ''
        or split_part(p_receipt_path, '/', 4) <> ''
        or not exists (
            select 1 from storage.objects
            where bucket_id = 'pantry-receipts' and name = p_receipt_path
        )
    ) then raise exception 'Receipt photo not found'; end if;
    if p_items is null or jsonb_typeof(p_items) <> 'array'
       or jsonb_array_length(p_items) < cardinality(p_item_ids)
       or jsonb_array_length(p_items) > 500 then
        raise exception 'Invalid trip items';
    end if;

    perform 1 from public.pantry_items
      where list_id = p_list_id and user_id = v_user and id = any(p_item_ids)
      order by id for update;
    select count(*) into v_count from public.pantry_items
      where list_id = p_list_id and user_id = v_user and checked and id = any(p_item_ids);
    if v_count <> cardinality(p_item_ids) then
        raise exception 'Checked items changed; reload and review the trip';
    end if;
    -- Every selected item must occur once; extra receipt items have no source ID.
    if (select count(distinct value->>'source_id') from jsonb_array_elements(p_items)
        where value->>'source_id' = any (
            select unnest(p_item_ids)::text
        )) <> cardinality(p_item_ids)
       or exists (
           select 1 from jsonb_array_elements(p_items) a
           where a.value->>'source_id' is not null
           and not ((a.value->>'source_id') = any (select unnest(p_item_ids)::text))
       )
       or (select count(*) from jsonb_array_elements(p_items) a
           where a.value->>'source_id' is not null) <> cardinality(p_item_ids) then
        raise exception 'Trip items do not match the checked list items';
    end if;

    insert into public.pantry_trips (id, user_id, list_name, total, receipt_path)
      values (p_trip_id, v_user, v_list_name, p_total, p_receipt_path);
    for v_row in select value from jsonb_array_elements(p_items) loop
        insert into public.pantry_trip_items (trip_id, user_id, name, quantity, unit, line_total)
          values (p_trip_id, v_user, trim(v_row->>'name'),
                  (v_row->>'quantity')::numeric, coalesce(v_row->>'unit', ''),
                  nullif(v_row->>'line_total', '')::numeric);
    end loop;
    delete from public.pantry_items
      where list_id = p_list_id and user_id = v_user and checked and id = any(p_item_ids);
    return p_trip_id;
end;
$$;

revoke all on function public.pantry_finish_trip(uuid, uuid, uuid[], numeric, text, jsonb) from public;
grant execute on function public.pantry_finish_trip(uuid, uuid, uuid[], numeric, text, jsonb) to authenticated;
