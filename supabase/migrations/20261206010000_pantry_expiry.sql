-- Apply after the Pantry appearance and push reminder migrations.
begin;

alter table public.pantry_stock
    add column best_before date,
    add column expiry_timezone text,
    add constraint pantry_stock_expiry_timezone_check
        check ((best_before is null and expiry_timezone is null)
            or (best_before is not null and expiry_timezone is not null
                and length(expiry_timezone) between 1 and 100));

alter table public.push_reminders drop constraint push_reminders_item_type_check;
alter table public.push_reminders add constraint push_reminders_item_type_check
    check (item_type in ('task', 'event', 'pantry'));
alter table public.push_reminders drop constraint push_reminders_url_check;
alter table public.push_reminders add constraint push_reminders_url_check
    check (url in ('tasks.html', 'calendar.html', 'pantry.html#stock'));
grant select on public.pantry_stock to service_role;

create function public.pantry_sync_expiry_reminder()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
    v_due timestamptz;
    v_remind timestamptz;
begin
    if tg_op = 'UPDATE' and old.best_before is not distinct from new.best_before
        and old.expiry_timezone is not distinct from new.expiry_timezone
        and (old.quantity > 0) = (new.quantity > 0) then
        return new;
    end if;
    if tg_op <> 'INSERT' then
        delete from public.push_reminders
        where user_id = old.user_id and item_type = 'pantry' and item_id = old.id::text;
    end if;
    if tg_op = 'DELETE' then return old; end if;
    if new.best_before is not null and new.quantity > 0 then
        v_due := (new.best_before + time '23:59') at time zone new.expiry_timezone;
        v_remind := ((new.best_before - 3) + time '09:00') at time zone new.expiry_timezone;
        if v_due > now() then
            insert into public.push_reminders
                (user_id, item_type, item_id, offset_minutes, due_on, due_time, due_at, remind_at, url)
            values (new.user_id, 'pantry', new.id::text, 4320, new.best_before, time '23:59',
                    v_due, greatest(v_remind, now()), 'pantry.html#stock');
        end if;
    end if;
    return new;
end;
$$;
revoke all on function public.pantry_sync_expiry_reminder() from public;
create trigger pantry_stock_expiry_reminder
    after insert or update or delete on public.pantry_stock
    for each row execute function public.pantry_sync_expiry_reminder();

-- Purchases without dates must not be added to an existing dated batch.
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
           and best_before is null
           and coalesce(appearance->>'barcode', '') = coalesce(new.appearance->>'barcode', '')
         order by created_at limit 1);
    if not found then
        insert into public.pantry_stock (user_id, name, quantity, unit, appearance)
        values (new.user_id, trim(new.name), new.quantity, new.unit, new.appearance);
    end if;
    return new;
end;
$$;
commit;
