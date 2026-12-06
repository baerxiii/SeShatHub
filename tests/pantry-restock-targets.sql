-- Run in an isolated database after all Pantry migrations.
begin;
insert into auth.users(id) values
    ('00000000-0000-0000-0000-000000000081'),
    ('00000000-0000-0000-0000-000000000082'),
    ('00000000-0000-0000-0000-000000000083');
insert into public.pantry_households(id, owner_id, name) values
    ('10000000-0000-0000-0000-000000000081', '00000000-0000-0000-0000-000000000081', 'Home');
insert into public.pantry_household_members(household_id, user_id) values
    ('10000000-0000-0000-0000-000000000081', '00000000-0000-0000-0000-000000000081'),
    ('10000000-0000-0000-0000-000000000081', '00000000-0000-0000-0000-000000000082');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000081', true);
insert into public.pantry_restock_targets(user_id, name_key, unit_key, target_quantity)
values ('00000000-0000-0000-0000-000000000081', 'rice', 'bag', 4)
on conflict (user_id, household_id, name_key, unit_key, barcode)
do update set target_quantity = excluded.target_quantity;
insert into public.pantry_restock_targets(user_id, name_key, unit_key, target_quantity)
values ('00000000-0000-0000-0000-000000000081', 'rice', 'bag', 5)
on conflict (user_id, household_id, name_key, unit_key, barcode)
do update set target_quantity = excluded.target_quantity;
insert into public.pantry_restock_targets(user_id, household_id, name_key, unit_key, target_quantity)
values ('00000000-0000-0000-0000-000000000081', '10000000-0000-0000-0000-000000000081', 'rice', 'bag', 6);
do $$
begin
    if (select count(*) from public.pantry_restock_targets) <> 2
       or not exists (select 1 from public.pantry_restock_targets where household_id is null and target_quantity = 5) then
        raise exception 'Personal upsert or separate household target failed';
    end if;
    begin
        update public.pantry_restock_targets set target_quantity = 0 where household_id is null;
        raise exception 'Zero target unexpectedly accepted';
    exception when check_violation then null;
    end;
    begin
        update public.pantry_restock_targets set target_quantity = 'NaN' where household_id is null;
        raise exception 'NaN target unexpectedly accepted';
    exception when check_violation then null;
    end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000082', true);
do $$
begin
    if (select count(*) from public.pantry_restock_targets) <> 1 then
        raise exception 'Member can see personal targets or cannot see shared targets';
    end if;
    insert into public.pantry_restock_targets(user_id, household_id, name_key, unit_key, target_quantity)
    values ('00000000-0000-0000-0000-000000000081', '10000000-0000-0000-0000-000000000081', 'rice', 'bag', 7)
    on conflict (user_id, household_id, name_key, unit_key, barcode)
    do update set target_quantity = excluded.target_quantity;
    if not exists (select 1 from public.pantry_restock_targets where target_quantity = 7) then
        raise exception 'Member could not edit shared target';
    end if;
    begin
        insert into public.pantry_restock_targets(user_id, name_key, target_quantity)
        values ('00000000-0000-0000-0000-000000000081', 'stolen', 1);
        raise exception 'Member could create an owner personal target';
    exception when insufficient_privilege then null;
    end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000083', true);
do $$
begin
    if exists (select 1 from public.pantry_restock_targets) then
        raise exception 'Non-member can see targets';
    end if;
end $$;
rollback;
