-- Run against an isolated database after the deposit override migration.
insert into auth.users(id) values ('00000000-0000-0000-0000-000000000001'),
    ('00000000-0000-0000-0000-000000000002');
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
insert into public.pantry_deposit_overrides(user_id, region, name_key, rate)
values ('00000000-0000-0000-0000-000000000001', 'BC', 'pop', 0.10);
do $$
begin
    begin
        insert into public.pantry_deposit_overrides(user_id, region, name_key, rate)
        values ('00000000-0000-0000-0000-000000000001', 'BC', 'bad', -1);
        raise exception 'Negative override accepted';
    exception when check_violation then null;
    end;
    begin
        insert into public.pantry_deposit_overrides(user_id, region, name_key, rate)
        values ('00000000-0000-0000-0000-000000000001', 'ZZ', 'bad', 1);
        raise exception 'Invalid region accepted';
    exception when check_violation then null;
    end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
do $$
begin
    if exists (select 1 from public.pantry_deposit_overrides) then
        raise exception 'Another user can read deposit overrides';
    end if;
    begin
        insert into public.pantry_deposit_overrides(user_id, region, name_key, rate)
        values ('00000000-0000-0000-0000-000000000001', 'ON', 'pop', 0.20);
        raise exception 'Another user can create deposit overrides';
    exception when insufficient_privilege then null;
    end;
end $$;
insert into public.pantry_deposit_overrides(user_id, region, name_key, rate)
values ('00000000-0000-0000-0000-000000000002', 'ON', 'pop', 0);
do $$
begin
    if (select count(*) from public.pantry_deposit_overrides) <> 1 then
        raise exception 'User cannot see only their own override';
    end if;
end $$;
reset role;
