-- Run in an isolated database after all Pantry migrations.
begin;
insert into auth.users(id) values ('00000000-0000-0000-0000-000000000061');
insert into public.pantry_households(id, owner_id, name) values
    ('10000000-0000-0000-0000-000000000061', '00000000-0000-0000-0000-000000000061', 'Home');
insert into public.pantry_household_members(household_id, user_id) values
    ('10000000-0000-0000-0000-000000000061', '00000000-0000-0000-0000-000000000061');
insert into public.pantry_stock(id, user_id, household_id, name, quantity, storage_location) values
    ('20000000-0000-0000-0000-000000000061', '00000000-0000-0000-0000-000000000061', null, 'Milk', 2, 'Fridge'),
    ('20000000-0000-0000-0000-000000000062', '00000000-0000-0000-0000-000000000061', null, 'Milk', 3, ''),
    ('20000000-0000-0000-0000-000000000063', '00000000-0000-0000-0000-000000000061', '10000000-0000-0000-0000-000000000061', 'Milk', 4, 'Freezer'),
    ('20000000-0000-0000-0000-000000000064', '00000000-0000-0000-0000-000000000061', null, 'Eggs', 2, 'Fridge');
insert into public.pantry_trips(id, user_id, household_id, list_name) values
    ('30000000-0000-0000-0000-000000000061', '00000000-0000-0000-0000-000000000061', null, 'Personal'),
    ('30000000-0000-0000-0000-000000000062', '00000000-0000-0000-0000-000000000061', '10000000-0000-0000-0000-000000000061', 'Shared');
insert into public.pantry_trip_items(trip_id, user_id, name, quantity) values
    ('30000000-0000-0000-0000-000000000061', '00000000-0000-0000-0000-000000000061', 'Milk', 1),
    ('30000000-0000-0000-0000-000000000061', '00000000-0000-0000-0000-000000000061', 'Eggs', 1),
    ('30000000-0000-0000-0000-000000000062', '00000000-0000-0000-0000-000000000061', 'Milk', 1);
do $$
begin
    if not exists (select 1 from public.pantry_stock where id = '20000000-0000-0000-0000-000000000061' and quantity = 2)
       or not exists (select 1 from public.pantry_stock where id = '20000000-0000-0000-0000-000000000062' and quantity = 4)
       or not exists (select 1 from public.pantry_stock where id = '20000000-0000-0000-0000-000000000063' and quantity = 4)
       or not exists (select 1 from public.pantry_stock where household_id is null and name = 'Eggs' and storage_location = '' and quantity = 1)
       or not exists (select 1 from public.pantry_stock where household_id = '10000000-0000-0000-0000-000000000061' and name = 'Milk' and storage_location = '' and quantity = 1) then
        raise exception 'Checkout mixed located or separate-workspace stock';
    end if;
    begin
        update public.pantry_stock set storage_location = repeat('x', 81) where id = '20000000-0000-0000-0000-000000000061';
        raise exception 'Long location unexpectedly accepted';
    exception when check_violation then null;
    end;
end $$;
rollback;
