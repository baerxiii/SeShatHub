-- Apply after the Pantry tables and original checkout migration.
begin;

alter table public.pantry_items
    add column estimated_unit_price numeric(12,2) check (estimated_unit_price >= 0),
    add column package_type text not null default 'each',
    add column package_count integer not null default 1 check (package_count > 0),
    add column size_value numeric check (size_value > 0),
    add column size_unit text not null default '',
    add column tax_class text not null default 'unknown'
        check (tax_class in ('unknown', 'exempt', 'gst', 'gst_pst', 'gst_liquor')),
    add column deposit_containers integer not null default 0 check (deposit_containers >= 0);

alter table public.pantry_trips
    add column tax_paid numeric(12,2) check (tax_paid >= 0),
    add column deposit_paid numeric(12,2) check (deposit_paid >= 0);

alter table public.pantry_trip_items
    add column package_type text not null default 'each',
    add column package_count integer not null default 1 check (package_count > 0),
    add column size_value numeric check (size_value > 0),
    add column size_unit text not null default '',
    add column tax_class text not null default 'unknown'
        check (tax_class in ('unknown', 'exempt', 'gst', 'gst_pst', 'gst_liquor')),
    add column deposit_containers integer not null default 0 check (deposit_containers >= 0);

create table public.pantry_price_memory (
    user_id uuid not null references auth.users(id) on delete cascade,
    name_key text not null,
    name text not null,
    unit text not null default '',
    estimated_unit_price numeric(12,2) check (estimated_unit_price >= 0),
    package_type text not null default 'each',
    package_count integer not null default 1 check (package_count > 0),
    size_value numeric check (size_value > 0),
    size_unit text not null default '',
    tax_class text not null default 'unknown'
        check (tax_class in ('unknown', 'exempt', 'gst', 'gst_pst', 'gst_liquor')),
    deposit_containers integer not null default 0 check (deposit_containers >= 0),
    updated_at timestamptz not null default now(),
    primary key (user_id, name_key)
);
alter table public.pantry_price_memory enable row level security;
create policy "Users manage their pantry price memory" on public.pantry_price_memory
    for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.pantry_price_memory to authenticated;

-- This version records reviewed tax and package information in the same transaction.
create function public.pantry_finish_trip_v2(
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
            package_type, package_count, size_value, size_unit, tax_class, deposit_containers
        ) values (
            p_trip_id, v_user, trim(v_row->>'name'), (v_row->>'quantity')::numeric,
            coalesce(v_row->>'unit', ''), nullif(v_row->>'line_total', '')::numeric,
            coalesce(nullif(v_row->>'package_type', ''), 'each'),
            coalesce(nullif(v_row->>'package_count', '')::integer, 1),
            nullif(v_row->>'size_value', '')::numeric, coalesce(v_row->>'size_unit', ''),
            coalesce(nullif(v_row->>'tax_class', ''), 'unknown'),
            coalesce(nullif(v_row->>'deposit_containers', '')::integer, 0)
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
revoke all on function public.pantry_finish_trip_v2(uuid, uuid, uuid[], numeric, text, jsonb, numeric, numeric) from public;
grant execute on function public.pantry_finish_trip_v2(uuid, uuid, uuid[], numeric, text, jsonb, numeric, numeric) to authenticated;
commit;
