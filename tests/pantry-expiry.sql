-- Run against an isolated database after all Pantry and push reminder migrations.
begin;
insert into auth.users(id) values ('00000000-0000-0000-0000-000000000081');
insert into public.pantry_stock(id, user_id, name, quantity, best_before, expiry_timezone)
values ('20000000-0000-0000-0000-000000000081', '00000000-0000-0000-0000-000000000081',
        'Milk', 2, current_date + 8, 'America/Toronto');
do $$
declare
    r public.push_reminders;
begin
    select * into strict r from public.push_reminders where item_id = '20000000-0000-0000-0000-000000000081';
    if r.item_type <> 'pantry' or r.url <> 'pantry.html#stock'
        or r.remind_at <> ((current_date + 5) + time '09:00') at time zone 'America/Toronto'
        or r.due_at <> ((current_date + 8) + time '23:59') at time zone 'America/Toronto' then
        raise exception 'Incorrect scheduled expiry reminder';
    end if;
end $$;
update public.push_reminders set status = 'sent' where item_id = '20000000-0000-0000-0000-000000000081';
update public.pantry_stock set quantity = 1 where id = '20000000-0000-0000-0000-000000000081';
do $$ begin
    if (select count(*) from public.push_reminders where item_id = '20000000-0000-0000-0000-000000000081' and status = 'sent') <> 1 then
        raise exception 'Quantity change duplicated a sent reminder';
    end if;
end $$;
update public.pantry_stock set best_before = current_date + 1, expiry_timezone = 'UTC'
where id = '20000000-0000-0000-0000-000000000081';
do $$ begin
    if not exists (select 1 from public.push_reminders
        where item_id = '20000000-0000-0000-0000-000000000081'
          and status = 'pending' and remind_at = now() and due_on = current_date + 1) then
        raise exception 'Near-term reminder was not rescheduled immediately';
    end if;
end $$;
update public.pantry_stock set quantity = 0 where id = '20000000-0000-0000-0000-000000000081';
do $$ begin
    if exists (select 1 from public.push_reminders where item_id = '20000000-0000-0000-0000-000000000081') then
        raise exception 'Empty batch retained a reminder';
    end if;
end $$;
update public.pantry_stock set quantity = 1 where id = '20000000-0000-0000-0000-000000000081';
do $$ begin
    if not exists (select 1 from public.push_reminders where item_id = '20000000-0000-0000-0000-000000000081') then
        raise exception 'Restocked batch did not regain reminder';
    end if;
end $$;
update public.pantry_stock set best_before = current_date - 1 where id = '20000000-0000-0000-0000-000000000081';
do $$ begin
    if exists (select 1 from public.push_reminders where item_id = '20000000-0000-0000-0000-000000000081') then
        raise exception 'Past batch scheduled a push';
    end if;
end $$;
update public.pantry_stock set best_before = current_date + 10 where id = '20000000-0000-0000-0000-000000000081';
insert into public.pantry_trips (id, user_id, list_name)
values ('30000000-0000-0000-0000-000000000081', '00000000-0000-0000-0000-000000000081', 'Test');
insert into public.pantry_trip_items (trip_id, user_id, name, quantity, unit)
values ('30000000-0000-0000-0000-000000000081', '00000000-0000-0000-0000-000000000081', 'Milk', 1, '');
do $$ begin
    if not exists (select 1 from public.pantry_stock where id = '20000000-0000-0000-0000-000000000081' and quantity = 1)
       or not exists (select 1 from public.pantry_stock where user_id = '00000000-0000-0000-0000-000000000081' and name = 'Milk' and best_before is null and quantity = 1) then
        raise exception 'Undated purchase was mixed into a dated batch';
    end if;
end $$;
delete from public.pantry_stock where id = '20000000-0000-0000-0000-000000000081';
do $$ begin
    if exists (select 1 from public.push_reminders where item_id = '20000000-0000-0000-0000-000000000081') then
        raise exception 'Deleted batch retained a reminder';
    end if;
end $$;
rollback;
