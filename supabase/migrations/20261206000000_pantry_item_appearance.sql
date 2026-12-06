begin;

alter table public.pantry_items add column appearance jsonb not null default '{}'::jsonb
    check (jsonb_typeof(appearance) = 'object');
alter table public.pantry_stock add column appearance jsonb not null default '{}'::jsonb
    check (jsonb_typeof(appearance) = 'object');
alter table public.pantry_trip_items add column appearance jsonb not null default '{}'::jsonb
    check (jsonb_typeof(appearance) = 'object');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pantry-item-photos', 'pantry-item-photos', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp']);
create policy "Users upload their pantry item photos" on storage.objects for insert to authenticated
    with check (bucket_id = 'pantry-item-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "Users read their pantry item photos" on storage.objects for select to authenticated
    using (bucket_id = 'pantry-item-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "Users delete their pantry item photos" on storage.objects for delete to authenticated
    using (bucket_id = 'pantry-item-photos' and (storage.foldername(name))[1] = auth.uid()::text);

create or replace function public.pantry_trip_item_to_stock()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
    update public.pantry_stock
       set quantity = quantity + new.quantity,
           appearance = case when appearance = '{}'::jsonb then new.appearance else appearance end
     where id = (
        select id from public.pantry_stock
         where user_id = new.user_id
           and lower(trim(name)) = lower(trim(new.name))
           and unit = new.unit
           and coalesce(appearance->>'barcode', '') = coalesce(new.appearance->>'barcode', '')
         order by created_at limit 1);
    if not found then
        insert into public.pantry_stock (user_id, name, quantity, unit, appearance)
        values (new.user_id, trim(new.name), new.quantity, new.unit, new.appearance);
    end if;
    return new;
end;
$$;

-- Preserve the exact source item's appearance before checkout deletes the list row.
create or replace function public.pantry_finish_trip_v2(
    p_trip_id uuid, p_list_id uuid, p_item_ids uuid[],
    p_total numeric, p_receipt_path text, p_items jsonb,
    p_tax_paid numeric, p_deposit_paid numeric
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
    v_user uuid := auth.uid();
    v_list_name text;
    v_count integer;
    v_row jsonb;
    v_price numeric;
begin
    if v_user is null then raise exception 'Sign in to save a trip'; end if;
    if p_trip_id is null or p_list_id is null then raise exception 'Missing trip or list'; end if;
    select name into v_list_name from public.pantry_lists
        where id = p_list_id and user_id = v_user for update;
    if not found then raise exception 'List not found'; end if;
    if exists (select 1 from public.pantry_trips where id = p_trip_id and user_id = v_user) then
        return p_trip_id;
    end if;
    if p_total is not null and (p_total < 0 or p_total > 9999999999.99 or p_total = 'NaN'::numeric)
        or p_tax_paid is not null and (p_tax_paid < 0 or p_tax_paid > 9999999999.99 or p_tax_paid = 'NaN'::numeric)
        or p_deposit_paid is not null and (p_deposit_paid < 0 or p_deposit_paid > 9999999999.99 or p_deposit_paid = 'NaN'::numeric)
    then raise exception 'Invalid receipt amount'; end if;
    if p_item_ids is null or cardinality(p_item_ids) = 0 then raise exception 'Check at least one item before saving'; end if;
    if p_receipt_path is not null and (
        split_part(p_receipt_path, '/', 1) <> v_user::text
        or split_part(p_receipt_path, '/', 2) <> p_trip_id::text
        or split_part(p_receipt_path, '/', 3) = ''
        or split_part(p_receipt_path, '/', 4) <> ''
        or not exists (select 1 from storage.objects where bucket_id = 'pantry-receipts' and name = p_receipt_path)
    ) then raise exception 'Receipt photo not found'; end if;
    if p_items is null or jsonb_typeof(p_items) <> 'array'
        or jsonb_array_length(p_items) < cardinality(p_item_ids) or jsonb_array_length(p_items) > 500
    then raise exception 'Invalid trip items'; end if;
    perform 1 from public.pantry_items
        where list_id = p_list_id and user_id = v_user and id = any(p_item_ids) order by id for update;
    select count(*) into v_count from public.pantry_items
        where list_id = p_list_id and user_id = v_user and checked and id = any(p_item_ids);
    if v_count <> cardinality(p_item_ids) then raise exception 'Checked items changed; reload and review the trip'; end if;
    if (select count(distinct value->>'source_id') from jsonb_array_elements(p_items)
        where value->>'source_id' = any (select unnest(p_item_ids)::text)) <> cardinality(p_item_ids)
        or exists (select 1 from jsonb_array_elements(p_items) a where a.value->>'source_id' is not null
            and not ((a.value->>'source_id') = any (select unnest(p_item_ids)::text)))
        or (select count(*) from jsonb_array_elements(p_items) a
            where a.value->>'source_id' is not null) <> cardinality(p_item_ids)
    then raise exception 'Trip items do not match the checked list items'; end if;

    insert into public.pantry_trips (id, user_id, list_name, total, receipt_path, tax_paid, deposit_paid)
        values (p_trip_id, v_user, v_list_name, p_total, p_receipt_path, p_tax_paid, p_deposit_paid);
    for v_row in select value from jsonb_array_elements(p_items) loop
        insert into public.pantry_trip_items (
            trip_id, user_id, name, quantity, unit, line_total,
            package_type, package_count, size_value, size_unit, tax_class, deposit_containers, appearance
        ) values (
            p_trip_id, v_user, trim(v_row->>'name'), (v_row->>'quantity')::numeric,
            coalesce(v_row->>'unit', ''), nullif(v_row->>'line_total', '')::numeric,
            coalesce(nullif(v_row->>'package_type', ''), 'each'),
            coalesce(nullif(v_row->>'package_count', '')::integer, 1),
            nullif(v_row->>'size_value', '')::numeric, coalesce(v_row->>'size_unit', ''),
            coalesce(nullif(v_row->>'tax_class', ''), 'unknown'),
            coalesce(nullif(v_row->>'deposit_containers', '')::integer, 0),
            coalesce((select appearance from public.pantry_items
                where id::text = v_row->>'source_id' and user_id = v_user and list_id = p_list_id), '{}'::jsonb)
        );
        if nullif(v_row->>'line_total', '') is not null or coalesce(v_row->>'tax_class', 'unknown') <> 'unknown' then
            v_price := case when nullif(v_row->>'line_total', '') is not null
                then round((v_row->>'line_total')::numeric / (v_row->>'quantity')::numeric, 2)
                else null end;
            insert into public.pantry_price_memory (
                user_id, name_key, name, unit, estimated_unit_price, package_type, package_count,
                size_value, size_unit, tax_class, deposit_containers
            ) values (
                v_user, lower(trim(v_row->>'name')), trim(v_row->>'name'), coalesce(v_row->>'unit', ''), v_price,
                coalesce(nullif(v_row->>'package_type', ''), 'each'),
                coalesce(nullif(v_row->>'package_count', '')::integer, 1),
                nullif(v_row->>'size_value', '')::numeric, coalesce(v_row->>'size_unit', ''),
                coalesce(nullif(v_row->>'tax_class', ''), 'unknown'),
                coalesce(nullif(v_row->>'deposit_containers', '')::integer, 0)
            ) on conflict (user_id, name_key) do update set
                name = excluded.name, unit = excluded.unit, estimated_unit_price = excluded.estimated_unit_price,
                package_type = excluded.package_type, package_count = excluded.package_count,
                size_value = excluded.size_value, size_unit = excluded.size_unit,
                tax_class = excluded.tax_class, deposit_containers = excluded.deposit_containers,
                updated_at = now();
        end if;
    end loop;
    delete from public.pantry_items
        where list_id = p_list_id and user_id = v_user and checked and id = any(p_item_ids);
    return p_trip_id;
end;
$$;
commit;
