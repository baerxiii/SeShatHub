-- Items bought on a saved trip are added to the household pantry stock.
begin;
create function public.pantry_trip_item_to_stock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    update public.pantry_stock
       set quantity = quantity + new.quantity
     where id = (
        select id from public.pantry_stock
         where user_id = new.user_id
           and lower(trim(name)) = lower(trim(new.name))
           and unit = new.unit
         order by created_at limit 1);
    if not found then
        insert into public.pantry_stock (user_id, name, quantity, unit)
        values (new.user_id, trim(new.name), new.quantity, new.unit);
    end if;
    return new;
end;
$$;
revoke all on function public.pantry_trip_item_to_stock() from public;
create trigger pantry_trip_item_to_stock
    after insert on public.pantry_trip_items
    for each row execute function public.pantry_trip_item_to_stock();
commit;
