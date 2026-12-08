begin;

alter table public.pantry_stock
    add column frozen_on date,
    add column portion_label text not null default '' check (length(portion_label) <= 120);

alter table public.seshat_hub_recipes
    add column servings numeric check (servings > 0 and servings <= 1000),
    add column ingredient_rows jsonb not null default '[]'::jsonb;

create function public.pantry_valid_ingredients(p_rows jsonb)
returns boolean language plpgsql immutable set search_path = ''
as $$
declare v_row jsonb;
begin
    if jsonb_typeof(p_rows) is distinct from 'array' then return false; end if;
    if jsonb_array_length(p_rows) > 200 then return false; end if;
    for v_row in select value from jsonb_array_elements(p_rows) loop
        if jsonb_typeof(v_row) is distinct from 'object'
           or jsonb_typeof(v_row->'name') is distinct from 'string'
           or length(trim(v_row->>'name')) not between 1 and 200
           or jsonb_typeof(v_row->'unit') is distinct from 'string'
           or length(v_row->>'unit') > 40 then return false; end if;
        if v_row ? 'quantity' and v_row->'quantity' <> 'null'::jsonb then
            if jsonb_typeof(v_row->'quantity') <> 'number' then return false; end if;
            if (v_row->>'quantity')::numeric <= 0 or (v_row->>'quantity')::numeric > 1000000 then return false; end if;
        end if;
    end loop;
    return true;
end;
$$;
alter table public.seshat_hub_recipes add constraint recipe_ingredient_rows_valid
    check (public.pantry_valid_ingredients(ingredient_rows) and (ingredient_rows = '[]'::jsonb or servings is not null));

create table public.pantry_stock_undo (
    id uuid primary key,
    actor_id uuid not null references auth.users(id) on delete cascade,
    before_row jsonb not null,
    after_row jsonb,
    created_at timestamptz not null default now(),
    undone boolean not null default false
);
alter table public.pantry_stock_undo enable row level security;
revoke all on public.pantry_stock_undo from public, anon, authenticated;
create index pantry_stock_undo_actor_created_idx on public.pantry_stock_undo(actor_id, created_at);

create function public.pantry_edit_stock(p_operation uuid, p_id uuid, p_quantity numeric default null, p_remove boolean default false, p_expected numeric default null)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_before public.pantry_stock; v_after jsonb; v_prior public.pantry_stock_undo;
begin
    if auth.uid() is null then raise exception 'Sign in to edit inventory'; end if;
    delete from public.pantry_stock_undo where actor_id = auth.uid() and created_at < now() - interval '24 hours';
    perform pg_advisory_xact_lock(hashtextextended(p_operation::text, 0));
    select * into v_prior from public.pantry_stock_undo where id = p_operation;
    if found then
        if v_prior.actor_id is distinct from auth.uid() then raise exception 'Operation is not accessible'; end if;
        return p_operation;
    end if;
    select * into v_before from public.pantry_stock where id = p_id for update;
    if not found or public.pantry_can_access(v_before.user_id, v_before.household_id) is not true then
        raise exception 'Inventory item is no longer accessible';
    end if;
    if v_before.quantity is distinct from p_expected then raise exception 'Quantity changed. Refresh your pantry before editing.'; end if;
    if p_remove then
        delete from public.pantry_stock where id = p_id;
    else
        if p_quantity is null or p_quantity < 0 or p_quantity >= 'Infinity'::numeric then
            raise exception 'Enter a finite non-negative quantity';
        end if;
        update public.pantry_stock set quantity = p_quantity where id = p_id returning to_jsonb(pantry_stock.*) into v_after;
    end if;
    insert into public.pantry_stock_undo(id, actor_id, before_row, after_row)
    values (p_operation, auth.uid(), to_jsonb(v_before), v_after);
    return p_operation;
end;
$$;

create function public.pantry_undo_stock(p_operation uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_undo public.pantry_stock_undo; v_current jsonb; v_before public.pantry_stock;
begin
    select * into v_undo from public.pantry_stock_undo where id = p_operation for update;
    if not found or v_undo.actor_id is distinct from auth.uid() then raise exception 'Undo is not accessible'; end if;
    v_before := jsonb_populate_record(null::public.pantry_stock, v_undo.before_row);
    if public.pantry_can_access(v_before.user_id, v_before.household_id) is not true then raise exception 'Inventory is no longer accessible'; end if;
    if v_undo.undone then return; end if;
    if v_undo.created_at < now() - interval '24 hours' then raise exception 'Undo has expired (24 hours)'; end if;
    select to_jsonb(s.*) into v_current from public.pantry_stock s where id = v_before.id for update;
    if v_current is distinct from v_undo.after_row then
        raise exception 'This item changed since that action. Refresh and review it instead of undoing.';
    end if;
    if v_undo.after_row is null then
        insert into public.pantry_stock select v_before.*;
    else
        update public.pantry_stock set quantity = v_before.quantity where id = v_before.id;
    end if;
    update public.pantry_stock_undo set undone = true where id = p_operation;
end;
$$;

create function public.pantry_put_away(p_items jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_item jsonb; v_stock public.pantry_stock;
begin
    if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'Expected storage assignments'; end if;
    if jsonb_array_length(p_items) not between 1 and 200 then raise exception 'Choose between 1 and 200 items'; end if;
    for v_item in select value from jsonb_array_elements(p_items) order by value->>'id' loop
        if length(trim(coalesce(v_item->>'location', ''))) not between 1 and 80 then
            raise exception 'Choose a storage location for each selected item';
        end if;
        select * into v_stock from public.pantry_stock where id = (v_item->>'id')::uuid for update;
        if not found or public.pantry_can_access(v_stock.user_id, v_stock.household_id) is not true then
            raise exception 'An inventory item is no longer accessible';
        end if;
        if v_stock.storage_location <> '' or v_stock.quantity is distinct from (v_item->>'quantity')::numeric then
            raise exception 'Inventory changed. Close this review and reopen Put groceries away.';
        end if;
        update public.pantry_stock set storage_location = trim(v_item->>'location') where id = v_stock.id;
    end loop;
end;
$$;

revoke all on function public.pantry_edit_stock(uuid, uuid, numeric, boolean, numeric) from public;
revoke all on function public.pantry_undo_stock(uuid) from public;
revoke all on function public.pantry_put_away(jsonb) from public;
grant execute on function public.pantry_edit_stock(uuid, uuid, numeric, boolean, numeric) to authenticated;
grant execute on function public.pantry_undo_stock(uuid) to authenticated;
grant execute on function public.pantry_put_away(jsonb) to authenticated;

-- A member can restore the exact deleted batch even if its photo has no
-- other live reference. Arbitrary new references still require access.
create or replace function public.pantry_check_photo_reference()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_path text := new.appearance->>'photo_path'; v_user uuid := auth.uid();
begin
    if tg_op = 'UPDATE' and new.appearance->>'photo_path' is not distinct from old.appearance->>'photo_path' then
        return new;
    end if;
    if v_path is null or v_path = '' or v_user is null or split_part(v_path, '/', 1) = v_user::text then
        return new;
    end if;
    if exists (select 1 from public.pantry_stock s
               where s.appearance->>'photo_path' = v_path and public.pantry_can_access(s.user_id, s.household_id))
       or exists (select 1 from public.pantry_items i join public.pantry_lists l on l.id = i.list_id
                  where i.appearance->>'photo_path' = v_path and public.pantry_can_access(l.user_id, l.household_id)) then
        return new;
    end if;
    if tg_table_name = 'pantry_stock' and tg_op = 'INSERT' and exists (
        select 1 from public.pantry_stock_undo u
        where u.actor_id = v_user and not u.undone and u.after_row is null
          and u.created_at >= now() - interval '24 hours' and u.before_row = to_jsonb(new)
          and public.pantry_can_access((u.before_row->>'user_id')::uuid, (u.before_row->>'household_id')::uuid)
    ) then return new; end if;
    raise exception 'Photo is not available to this user';
end;
$$;

-- A labelled/frozen batch must not absorb new, unassigned purchases.
create or replace function public.pantry_trip_item_to_stock()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_household uuid;
begin
    select household_id into v_household from public.pantry_trips where id = new.trip_id and user_id = new.user_id;
    update public.pantry_stock
       set quantity = quantity + new.quantity,
           appearance = case when appearance = '{}'::jsonb then new.appearance else appearance end
     where id = (
        select id from public.pantry_stock
         where user_id = new.user_id
           and household_id is not distinct from v_household
           and lower(trim(name)) = lower(trim(new.name))
           and unit = new.unit and best_before is null and storage_location = ''
           and frozen_on is null and portion_label = ''
           and coalesce(appearance->>'barcode', '') = coalesce(new.appearance->>'barcode', '')
         order by created_at limit 1);
    if not found then
        insert into public.pantry_stock (user_id, household_id, name, quantity, unit, appearance)
        values (new.user_id, v_household, trim(new.name), new.quantity, new.unit, new.appearance);
    end if;
    return new;
end;
$$;

commit;
