-- Apply after the Pantry household migration.
begin;

alter table public.pantry_stock
    add column storage_location text not null default ''
    check (length(storage_location) <= 80 and storage_location = trim(storage_location));

-- Checkout has no location information, so never merge it into located stock.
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
