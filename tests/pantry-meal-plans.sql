-- Run in an isolated database after all Pantry migrations.
begin;
insert into auth.users(id) values
    ('00000000-0000-0000-0000-000000000091'),
    ('00000000-0000-0000-0000-000000000092'),
    ('00000000-0000-0000-0000-000000000093');
insert into public.pantry_households(id, owner_id, name) values
    ('10000000-0000-0000-0000-000000000091', '00000000-0000-0000-0000-000000000091', 'Home');
insert into public.pantry_household_members(household_id, user_id) values
    ('10000000-0000-0000-0000-000000000091', '00000000-0000-0000-0000-000000000091'),
    ('10000000-0000-0000-0000-000000000091', '00000000-0000-0000-0000-000000000092');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000091', true);
insert into public.pantry_meal_plans(user_id, week_start, slots) values
    ('00000000-0000-0000-0000-000000000091', '2026-06-08', '{"mon_dinner":{"title":"Soup","ingredients":"Beans"}}')
on conflict (user_id, household_id, week_start)
do update set slots = excluded.slots;
insert into public.pantry_meal_plans(user_id, household_id, week_start, slots) values
    ('00000000-0000-0000-0000-000000000091', '10000000-0000-0000-0000-000000000091', '2026-06-08', '{"fri_lunch":{"title":"Salad","ingredients":"Greens"}}');
insert into public.pantry_meal_plans(user_id, week_start, slots) values
    ('00000000-0000-0000-0000-000000000091', '2026-06-08', '{"mon_dinner":{"title":"Stew","ingredients":"Lentils"}}')
on conflict (user_id, household_id, week_start)
do update set slots = excluded.slots;
do $$
begin
    if (select count(*) from public.pantry_meal_plans) <> 2
       or not exists (
           select 1 from public.pantry_meal_plans
           where household_id is null and slots->'mon_dinner'->>'title' = 'Stew'
       ) then
        raise exception 'Personal upsert or separate household plan failed';
    end if;
    begin
        insert into public.pantry_meal_plans(user_id, week_start, slots)
        values ('00000000-0000-0000-0000-000000000091', '2026-06-09', '{}');
        raise exception 'Non-Monday week unexpectedly accepted';
    exception when check_violation then null;
    end;
    begin
        insert into public.pantry_meal_plans(user_id, week_start, slots)
        values ('00000000-0000-0000-0000-000000000091', '2026-06-08',
            (select jsonb_object_agg('slot_' || n, '{}'::jsonb) from generate_series(1, 22) as slots(n)));
        raise exception 'Too many meal slots unexpectedly accepted';
    exception when check_violation then null;
    end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000092', true);
do $$
begin
    if (select count(*) from public.pantry_meal_plans) <> 1 then
        raise exception 'Member can see personal plan or cannot see household plan';
    end if;
    insert into public.pantry_meal_plans(user_id, household_id, week_start, slots)
    values ('00000000-0000-0000-0000-000000000091', '10000000-0000-0000-0000-000000000091', '2026-06-08',
        '{"fri_lunch":{"title":"Pasta","ingredients":"Tomatoes"}}')
    on conflict (user_id, household_id, week_start)
    do update set slots = excluded.slots;
    if not exists (
        select 1 from public.pantry_meal_plans
        where household_id is not null and slots->'fri_lunch'->>'title' = 'Pasta'
    ) then
        raise exception 'Member could not edit shared plan';
    end if;
    begin
        insert into public.pantry_meal_plans(user_id, week_start, slots)
        values ('00000000-0000-0000-0000-000000000091', '2026-06-15', '{}');
        raise exception 'Member could create a personal plan for another user';
    exception when insufficient_privilege then null;
    end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000093', true);
do $$
begin
    if exists (select 1 from public.pantry_meal_plans) then
        raise exception 'Non-member can see meal plans';
    end if;
end $$;
rollback;
