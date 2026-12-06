-- Apply after all earlier Pantry and push reminder migrations.
begin;

create table public.pantry_households (
    id uuid primary key default gen_random_uuid(),
    owner_id uuid not null unique references auth.users(id) on delete cascade,
    name text not null check (length(trim(name)) between 1 and 120),
    created_at timestamptz not null default now()
);
create table public.pantry_household_members (
    household_id uuid not null references public.pantry_households(id) on delete cascade,
    user_id uuid not null unique references auth.users(id) on delete cascade,
    joined_at timestamptz not null default now(),
    primary key (household_id, user_id)
);
create table public.pantry_household_invitations (
    id uuid primary key default gen_random_uuid(),
    household_id uuid not null references public.pantry_households(id) on delete cascade,
    invitee_email text not null,
    created_at timestamptz not null default now(),
    unique (household_id, invitee_email)
);
alter table public.pantry_households enable row level security;
alter table public.pantry_household_members enable row level security;
alter table public.pantry_household_invitations enable row level security;

create function public.pantry_is_member(p_household uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (
    select 1 from public.pantry_household_members
    where household_id = p_household and user_id = auth.uid()
) $$;
create function public.pantry_is_owner(p_household uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (
    select 1 from public.pantry_households
    where id = p_household and owner_id = auth.uid()
) $$;
create function public.pantry_household_owner(p_household uuid)
returns uuid language sql stable security definer set search_path = ''
as $$ select owner_id from public.pantry_households
    where id = p_household and public.pantry_is_member(id) $$;
create function public.pantry_confirmed_email()
returns text language sql stable security definer set search_path = ''
as $$ select lower(email) from auth.users
    where id = auth.uid() and email_confirmed_at is not null $$;
revoke all on function public.pantry_is_member(uuid), public.pantry_is_owner(uuid),
    public.pantry_household_owner(uuid), public.pantry_confirmed_email() from public;
grant execute on function public.pantry_is_member(uuid), public.pantry_is_owner(uuid),
    public.pantry_household_owner(uuid), public.pantry_confirmed_email() to authenticated;

create policy "Members view their pantry household" on public.pantry_households
    for select to authenticated using (public.pantry_is_member(id));
create policy "Members view pantry household members" on public.pantry_household_members
    for select to authenticated using (public.pantry_is_member(household_id));
create policy "Users view their pantry invitations" on public.pantry_household_invitations
    for select to authenticated using (invitee_email = public.pantry_confirmed_email() or public.pantry_is_owner(household_id));
grant select on public.pantry_households, public.pantry_household_members,
    public.pantry_household_invitations to authenticated;
grant select on public.pantry_household_members to service_role;

create function public.pantry_create_household(p_name text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_id uuid; v_user uuid := auth.uid();
begin
    if v_user is null then raise exception 'Sign in first'; end if;
    if exists (select 1 from public.pantry_household_members where user_id = v_user) then
        raise exception 'You already belong to a household';
    end if;
    insert into public.pantry_households(owner_id, name) values (v_user, trim(p_name)) returning id into v_id;
    insert into public.pantry_household_members(household_id, user_id) values (v_id, v_user);
    return v_id;
end;
$$;

create function public.pantry_invite_household(p_household uuid, p_email text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
    if not public.pantry_is_owner(p_household) then raise exception 'Only the owner can invite members'; end if;
    if length(trim(p_email)) > 254 or trim(p_email) !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
        raise exception 'Enter a valid email address';
    end if;
    insert into public.pantry_household_invitations(household_id, invitee_email)
    values (p_household, lower(trim(p_email))) on conflict (household_id, invitee_email) do nothing;
end;
$$;

create function public.pantry_respond_invitation(p_invitation uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_household uuid; v_user uuid := auth.uid();
begin
    if v_user is null or p_accept is null then raise exception 'Sign in first'; end if;
    select household_id into v_household from public.pantry_household_invitations
        where id = p_invitation and invitee_email = public.pantry_confirmed_email() for update;
    if not found then raise exception 'Invitation not found'; end if;
    if p_accept then
        if exists (select 1 from public.pantry_household_members where user_id = v_user) then
            raise exception 'You already belong to a household';
        end if;
        insert into public.pantry_household_members(household_id, user_id) values (v_household, v_user);
        delete from public.pantry_household_invitations where invitee_email = public.pantry_confirmed_email();
    else
        delete from public.pantry_household_invitations where id = p_invitation;
    end if;
end;
$$;

create function public.pantry_remove_member(p_household uuid, p_user uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
    if auth.uid() is null or not public.pantry_is_member(p_household)
       or (auth.uid() <> p_user and not public.pantry_is_owner(p_household)) then
        raise exception 'Not allowed to remove this member';
    end if;
    if exists (select 1 from public.pantry_households where id = p_household and owner_id = p_user) then
        raise exception 'The household owner cannot leave';
    end if;
    delete from public.pantry_household_members where household_id = p_household and user_id = p_user;
    if not found then raise exception 'Member not found'; end if;
end;
$$;

create function public.pantry_cancel_invitation(p_invitation uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
    delete from public.pantry_household_invitations
    where id = p_invitation and public.pantry_is_owner(household_id);
    if not found then raise exception 'Invitation not found'; end if;
end;
$$;

create function public.pantry_household_people(p_household uuid)
returns table(user_id uuid, email text, is_owner boolean)
language sql stable security definer set search_path = ''
as $$
    select m.user_id, u.email::text, h.owner_id = m.user_id
    from public.pantry_household_members m
    join public.pantry_households h on h.id = m.household_id
    join auth.users u on u.id = m.user_id
    where m.household_id = p_household and public.pantry_is_member(p_household)
    order by (h.owner_id = m.user_id) desc, u.email;
$$;
create function public.pantry_my_household()
returns table(id uuid, name text, owner_id uuid)
language sql stable security definer set search_path = ''
as $$
    select h.id, h.name, h.owner_id from public.pantry_households h
    join public.pantry_household_members m on m.household_id = h.id
    where m.user_id = auth.uid();
$$;
create function public.pantry_pending_invitations()
returns table(id uuid, household_id uuid, household_name text, owner_email text)
language sql stable security definer set search_path = ''
as $$
    select i.id, h.id, h.name, u.email::text
    from public.pantry_household_invitations i
    join public.pantry_households h on h.id = i.household_id
    join auth.users u on u.id = h.owner_id
    where i.invitee_email = public.pantry_confirmed_email()
    order by i.created_at;
$$;
create function public.pantry_sent_invitations(p_household uuid)
returns table(id uuid, email text)
language sql stable security definer set search_path = ''
as $$
    select i.id, i.invitee_email from public.pantry_household_invitations i
    where i.household_id = p_household and public.pantry_is_owner(p_household)
    order by i.created_at;
$$;
revoke all on function public.pantry_create_household(text), public.pantry_invite_household(uuid, text),
    public.pantry_respond_invitation(uuid, boolean), public.pantry_remove_member(uuid, uuid),
    public.pantry_cancel_invitation(uuid), public.pantry_household_people(uuid),
    public.pantry_my_household(), public.pantry_pending_invitations(),
    public.pantry_sent_invitations(uuid) from public;
grant execute on function public.pantry_create_household(text), public.pantry_invite_household(uuid, text),
    public.pantry_respond_invitation(uuid, boolean), public.pantry_remove_member(uuid, uuid),
    public.pantry_cancel_invitation(uuid), public.pantry_household_people(uuid),
    public.pantry_my_household(), public.pantry_pending_invitations(),
    public.pantry_sent_invitations(uuid) to authenticated;

alter table public.pantry_lists add column household_id uuid references public.pantry_households(id) on delete cascade;
alter table public.pantry_stock add column household_id uuid references public.pantry_households(id) on delete cascade;
alter table public.pantry_trips add column household_id uuid references public.pantry_households(id) on delete cascade;
create index pantry_lists_household_idx on public.pantry_lists(household_id, created_at) where household_id is not null;
create index pantry_stock_household_idx on public.pantry_stock(household_id, created_at) where household_id is not null;
create index pantry_trips_household_idx on public.pantry_trips(household_id, completed_at) where household_id is not null;
create index pantry_items_photo_idx on public.pantry_items((appearance->>'photo_path')) where appearance ? 'photo_path';
create index pantry_stock_photo_idx on public.pantry_stock((appearance->>'photo_path')) where appearance ? 'photo_path';
create index pantry_trips_receipt_idx on public.pantry_trips(receipt_path) where receipt_path is not null;
alter table public.pantry_items drop constraint pantry_items_list_id_user_id_fkey;
alter table public.pantry_items add constraint pantry_items_list_id_user_id_fkey
    foreign key (list_id, user_id) references public.pantry_lists(id, user_id) on update cascade on delete cascade;

create function public.pantry_can_access(p_user uuid, p_household uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select case when p_household is null then p_user = auth.uid()
    else public.pantry_is_member(p_household) and p_user = public.pantry_household_owner(p_household) end $$;
revoke all on function public.pantry_can_access(uuid, uuid) from public;
grant execute on function public.pantry_can_access(uuid, uuid) to authenticated;

drop policy "Users manage their pantry lists" on public.pantry_lists;
create policy "Users manage accessible pantry lists" on public.pantry_lists for all to authenticated
    using (public.pantry_can_access(user_id, household_id))
    with check (public.pantry_can_access(user_id, household_id));
drop policy "Users manage their pantry stock" on public.pantry_stock;
create policy "Users manage accessible pantry stock" on public.pantry_stock for all to authenticated
    using (public.pantry_can_access(user_id, household_id))
    with check (public.pantry_can_access(user_id, household_id));
drop policy "Users manage their pantry items" on public.pantry_items;
create policy "Users manage accessible pantry items" on public.pantry_items for all to authenticated
    using (exists (select 1 from public.pantry_lists l where l.id = list_id and l.user_id = pantry_items.user_id))
    with check (exists (select 1 from public.pantry_lists l where l.id = list_id and l.user_id = pantry_items.user_id));
drop policy "Users manage their pantry trips" on public.pantry_trips;
create policy "Users manage accessible pantry trips" on public.pantry_trips for all to authenticated
    using (public.pantry_can_access(user_id, household_id))
    with check (public.pantry_can_access(user_id, household_id));
drop policy "Users manage their pantry trip items" on public.pantry_trip_items;
create policy "Users manage accessible pantry trip items" on public.pantry_trip_items for all to authenticated
    using (exists (select 1 from public.pantry_trips t where t.id = trip_id and t.user_id = pantry_trip_items.user_id))
    with check (exists (select 1 from public.pantry_trips t where t.id = trip_id and t.user_id = pantry_trip_items.user_id));

-- A member may share their own data, but only the owner may take it private.
create function public.pantry_check_scope_change()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
    if old.household_id is not null and new.household_id is distinct from old.household_id
        and (new.household_id is not null or not public.pantry_is_owner(old.household_id)) then
        raise exception 'Only the household owner can move shared data to personal';
    end if;
    return new;
end;
$$;
revoke all on function public.pantry_check_scope_change() from public;
create trigger pantry_list_scope_change before update on public.pantry_lists
    for each row execute function public.pantry_check_scope_change();
create trigger pantry_stock_scope_change before update on public.pantry_stock
    for each row execute function public.pantry_check_scope_change();
create trigger pantry_trip_scope_change before update on public.pantry_trips
    for each row execute function public.pantry_check_scope_change();

create function public.pantry_check_item_list()
returns trigger language plpgsql set search_path = ''
as $$
begin
    if old.list_id <> new.list_id then raise exception 'Items cannot be moved between lists'; end if;
    return new;
end;
$$;
revoke all on function public.pantry_check_item_list() from public;
create trigger pantry_item_list_change before update on public.pantry_items
    for each row execute function public.pantry_check_item_list();

-- A photo reference can only be introduced by its owner or copied from an
-- item the caller can already access. This prevents forging storage references.
create function public.pantry_check_photo_reference()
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
    raise exception 'Photo is not available to this user';
end;
$$;
revoke all on function public.pantry_check_photo_reference() from public;
create trigger pantry_stock_photo_reference before insert or update on public.pantry_stock
    for each row execute function public.pantry_check_photo_reference();
create trigger pantry_item_photo_reference before insert or update on public.pantry_items
    for each row execute function public.pantry_check_photo_reference();

create function public.pantry_can_read_photo(p_path text)
returns boolean language sql stable security definer set search_path = ''
as $$
    select exists (select 1 from public.pantry_stock s
                   where s.appearance->>'photo_path' = p_path and public.pantry_can_access(s.user_id, s.household_id))
        or exists (select 1 from public.pantry_items i join public.pantry_lists l on l.id = i.list_id
                   where i.appearance->>'photo_path' = p_path and public.pantry_can_access(l.user_id, l.household_id));
$$;
revoke all on function public.pantry_can_read_photo(text) from public;
grant execute on function public.pantry_can_read_photo(text) to authenticated;
create policy "Members read shared pantry item photos" on storage.objects for select to authenticated
    using (bucket_id = 'pantry-item-photos' and public.pantry_can_read_photo(name));

-- Dated shared stock gets a separate reminder for every current member.
create or replace function public.pantry_sync_expiry_reminder()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_due timestamptz; v_remind timestamptz;
begin
    if tg_op = 'UPDATE' and old.best_before is not distinct from new.best_before
        and old.expiry_timezone is not distinct from new.expiry_timezone
        and old.household_id is not distinct from new.household_id
        and old.user_id = new.user_id and (old.quantity > 0) = (new.quantity > 0) then
        return new;
    end if;
    if tg_op <> 'INSERT' then
        delete from public.push_reminders where item_type = 'pantry' and item_id = old.id::text;
    end if;
    if tg_op = 'DELETE' then return old; end if;
    if new.best_before is not null and new.quantity > 0 then
        v_due := (new.best_before + time '23:59') at time zone new.expiry_timezone;
        v_remind := ((new.best_before - 3) + time '09:00') at time zone new.expiry_timezone;
        if v_due > now() then
            insert into public.push_reminders
                (user_id, item_type, item_id, offset_minutes, due_on, due_time, due_at, remind_at, url)
            select recipient.user_id, 'pantry', new.id::text, 4320, new.best_before, time '23:59',
                   v_due, greatest(v_remind, now()), 'pantry.html#stock'
            from (
                select new.user_id as user_id where new.household_id is null
                union all
                select user_id from public.pantry_household_members where household_id = new.household_id
            ) recipient;
        end if;
    end if;
    return new;
end;
$$;

create function public.pantry_member_reminders()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
    if tg_op = 'DELETE' then
        delete from public.push_reminders r where r.user_id = old.user_id and r.item_type = 'pantry'
            and exists (select 1 from public.pantry_stock s
                        where s.id::text = r.item_id and s.household_id = old.household_id);
        return old;
    end if;
    insert into public.push_reminders
        (user_id, item_type, item_id, offset_minutes, due_on, due_time, due_at, remind_at, url)
    select new.user_id, 'pantry', s.id::text, 4320, s.best_before, time '23:59',
           (s.best_before + time '23:59') at time zone s.expiry_timezone,
           greatest(((s.best_before - 3) + time '09:00') at time zone s.expiry_timezone, now()),
           'pantry.html#stock'
    from public.pantry_stock s where s.household_id = new.household_id
        and s.quantity > 0 and s.best_before is not null
        and (s.best_before + time '23:59') at time zone s.expiry_timezone > now()
    on conflict (user_id, item_type, item_id, offset_minutes, due_at) do nothing;
    return new;
end;
$$;
revoke all on function public.pantry_member_reminders() from public;
create trigger pantry_members_reminders after insert or delete on public.pantry_household_members
    for each row execute function public.pantry_member_reminders();

-- The original receipt constraint assumes the list owner uploads the photo.
-- Shared checkouts can instead use the signed-in member's private upload.
alter table public.pantry_trips drop constraint pantry_trips_check;
create function public.pantry_check_receipt_reference()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
    if tg_op = 'UPDATE' and new.receipt_path is not distinct from old.receipt_path then return new; end if;
    if new.receipt_path is not null and auth.uid() is not null
        and split_part(new.receipt_path, '/', 1) <> auth.uid()::text then
        raise exception 'Receipt must belong to the signed-in user';
    end if;
    return new;
end;
$$;
revoke all on function public.pantry_check_receipt_reference() from public;
create trigger pantry_trip_receipt_reference before insert or update on public.pantry_trips
    for each row execute function public.pantry_check_receipt_reference();
create function public.pantry_can_read_receipt(p_path text)
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (
    select 1 from public.pantry_trips t where t.receipt_path = p_path
      and t.household_id is not null and public.pantry_can_access(t.user_id, t.household_id)
) $$;
revoke all on function public.pantry_can_read_receipt(text) from public;
grant execute on function public.pantry_can_read_receipt(text) to authenticated;
create policy "Members read shared pantry receipts" on storage.objects for select to authenticated
    using (bucket_id = 'pantry-receipts' and public.pantry_can_read_receipt(name));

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
           and unit = new.unit and best_before is null
           and coalesce(appearance->>'barcode', '') = coalesce(new.appearance->>'barcode', '')
         order by created_at limit 1);
    if not found then
        insert into public.pantry_stock (user_id, household_id, name, quantity, unit, appearance)
        values (new.user_id, v_household, trim(new.name), new.quantity, new.unit, new.appearance);
    end if;
    return new;
end;
$$;

create or replace function public.pantry_finish_trip_v2(
    p_trip_id uuid, p_list_id uuid, p_item_ids uuid[],
    p_total numeric, p_receipt_path text, p_items jsonb,
    p_tax_paid numeric, p_deposit_paid numeric
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
    v_actor uuid := auth.uid();
    v_owner uuid;
    v_household uuid;
    v_list_name text;
    v_count integer;
    v_row jsonb;
    v_price numeric;
begin
    if v_actor is null then raise exception 'Sign in to save a trip'; end if;
    if p_trip_id is null or p_list_id is null then raise exception 'Missing trip or list'; end if;
    select name, user_id, household_id into v_list_name, v_owner, v_household
        from public.pantry_lists where id = p_list_id and public.pantry_can_access(user_id, household_id) for update;
    if not found then raise exception 'List not found'; end if;
    if exists (select 1 from public.pantry_trips where id = p_trip_id and user_id = v_owner
               and household_id is not distinct from v_household) then
        return p_trip_id;
    end if;
    if p_total is not null and (p_total < 0 or p_total > 9999999999.99 or p_total = 'NaN'::numeric)
        or p_tax_paid is not null and (p_tax_paid < 0 or p_tax_paid > 9999999999.99 or p_tax_paid = 'NaN'::numeric)
        or p_deposit_paid is not null and (p_deposit_paid < 0 or p_deposit_paid > 9999999999.99 or p_deposit_paid = 'NaN'::numeric)
    then raise exception 'Invalid receipt amount'; end if;
    if p_item_ids is null or cardinality(p_item_ids) = 0 then raise exception 'Check at least one item before saving'; end if;
    if p_receipt_path is not null and (
        split_part(p_receipt_path, '/', 1) <> v_actor::text
        or split_part(p_receipt_path, '/', 2) <> p_trip_id::text
        or split_part(p_receipt_path, '/', 3) = ''
        or split_part(p_receipt_path, '/', 4) <> ''
        or not exists (select 1 from storage.objects where bucket_id = 'pantry-receipts' and name = p_receipt_path)
    ) then raise exception 'Receipt photo not found'; end if;
    if p_items is null or jsonb_typeof(p_items) <> 'array'
        or jsonb_array_length(p_items) < cardinality(p_item_ids) or jsonb_array_length(p_items) > 500
    then raise exception 'Invalid trip items'; end if;
    perform 1 from public.pantry_items
        where list_id = p_list_id and user_id = v_owner and id = any(p_item_ids) order by id for update;
    select count(*) into v_count from public.pantry_items
        where list_id = p_list_id and user_id = v_owner and checked and id = any(p_item_ids);
    if v_count <> cardinality(p_item_ids) then raise exception 'Checked items changed; reload and review the trip'; end if;
    if (select count(distinct value->>'source_id') from jsonb_array_elements(p_items)
        where value->>'source_id' = any (select unnest(p_item_ids)::text)) <> cardinality(p_item_ids)
        or exists (select 1 from jsonb_array_elements(p_items) a where a.value->>'source_id' is not null
            and not ((a.value->>'source_id') = any (select unnest(p_item_ids)::text)))
        or (select count(*) from jsonb_array_elements(p_items) a
            where a.value->>'source_id' is not null) <> cardinality(p_item_ids)
    then raise exception 'Trip items do not match the checked list items'; end if;

    insert into public.pantry_trips (id, user_id, household_id, list_name, total, receipt_path, tax_paid, deposit_paid)
        values (p_trip_id, v_owner, v_household, v_list_name, p_total, p_receipt_path, p_tax_paid, p_deposit_paid);
    for v_row in select value from jsonb_array_elements(p_items) loop
        insert into public.pantry_trip_items (
            trip_id, user_id, name, quantity, unit, line_total,
            package_type, package_count, size_value, size_unit, tax_class, deposit_containers, appearance
        ) values (
            p_trip_id, v_owner, trim(v_row->>'name'), (v_row->>'quantity')::numeric,
            coalesce(v_row->>'unit', ''), nullif(v_row->>'line_total', '')::numeric,
            coalesce(nullif(v_row->>'package_type', ''), 'each'),
            coalesce(nullif(v_row->>'package_count', '')::integer, 1),
            nullif(v_row->>'size_value', '')::numeric, coalesce(v_row->>'size_unit', ''),
            coalesce(nullif(v_row->>'tax_class', ''), 'unknown'),
            coalesce(nullif(v_row->>'deposit_containers', '')::integer, 0),
            coalesce((select appearance from public.pantry_items
                where id::text = v_row->>'source_id' and user_id = v_owner and list_id = p_list_id), '{}'::jsonb)
        );
        if nullif(v_row->>'line_total', '') is not null or coalesce(v_row->>'tax_class', 'unknown') <> 'unknown' then
            v_price := case when nullif(v_row->>'line_total', '') is not null
                then round((v_row->>'line_total')::numeric / (v_row->>'quantity')::numeric, 2)
                else null end;
            insert into public.pantry_price_memory (
                user_id, name_key, name, unit, estimated_unit_price, package_type, package_count,
                size_value, size_unit, tax_class, deposit_containers
            ) values (
                v_actor, lower(trim(v_row->>'name')), trim(v_row->>'name'), coalesce(v_row->>'unit', ''), v_price,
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
        where list_id = p_list_id and user_id = v_owner and checked and id = any(p_item_ids);
    return p_trip_id;
end;
$$;

commit;
