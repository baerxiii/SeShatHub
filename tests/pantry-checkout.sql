-- Run against an isolated database after the Pantry schema and checkout migrations.
insert into auth.users(id) values ('00000000-0000-0000-0000-000000000001'),
    ('00000000-0000-0000-0000-000000000002');
insert into public.pantry_lists(id, user_id, name) values
    ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'Weekly');
insert into public.pantry_items(id, user_id, list_id, name, checked) values
    ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Milk', true),
    ('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Bread', false);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
do $$
begin
    begin
        perform public.pantry_finish_trip(
            '30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
            array['20000000-0000-0000-0000-000000000001'::uuid], 5, null,
            '[{"source_id":"20000000-0000-0000-0000-000000000001","name":"Milk","quantity":1}]');
        raise exception 'Another user could finish this list';
    exception when raise_exception then
        if sqlerrm <> 'List not found' then raise; end if;
    end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
do $$
begin
    begin
        perform public.pantry_finish_trip(
            '30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
            array['20000000-0000-0000-0000-000000000001'::uuid], 5,
            '00000000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000001/receipt.jpg',
            '[{"source_id":"20000000-0000-0000-0000-000000000001","name":"Milk","quantity":1}]');
        raise exception 'Missing receipt unexpectedly accepted';
    exception when raise_exception then
        if sqlerrm <> 'Receipt photo not found' then raise; end if;
    end;
    begin
        perform public.pantry_finish_trip(
            '30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
            array['20000000-0000-0000-0000-000000000001'::uuid], 5, null,
            '[{"source_id":"20000000-0000-0000-0000-000000000001","name":"Milk","quantity":1},{"source_id":"20000000-0000-0000-0000-000000000001","name":"Duplicate","quantity":1}]');
        raise exception 'Duplicate item unexpectedly accepted';
    exception when raise_exception then
        if sqlerrm <> 'Trip items do not match the checked list items' then raise; end if;
    end;
    begin
        perform public.pantry_finish_trip(
            '30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
            array['20000000-0000-0000-0000-000000000001'::uuid], 5, null,
            '[{"source_id":"20000000-0000-0000-0000-000000000001","name":"","quantity":1}]');
        raise exception 'Invalid trip unexpectedly succeeded';
    exception when check_violation then null;
    end;
    if exists (select 1 from public.pantry_trips) or
       not exists (select 1 from public.pantry_items where name = 'Milk') then
        raise exception 'Failed checkout was not rolled back';
    end if;
end $$;
select public.pantry_finish_trip(
    '30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
    array['20000000-0000-0000-0000-000000000001'::uuid], 5, null,
    '[{"source_id":"20000000-0000-0000-0000-000000000001","name":"Milk","quantity":1,"line_total":"3.99"},{"source_id":null,"name":"Extra","quantity":1}]');
select public.pantry_finish_trip(
    '30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
    array['20000000-0000-0000-0000-000000000001'::uuid], 5, null,
    '[{"source_id":"20000000-0000-0000-0000-000000000001","name":"Milk","quantity":1}]');
do $$
begin
    if (select count(*) from public.pantry_trips) <> 1
       or (select count(*) from public.pantry_trip_items) <> 2
       or exists (select 1 from public.pantry_items where name = 'Milk')
       or not exists (select 1 from public.pantry_items where name = 'Bread') then
        raise exception 'Trip or retry did not preserve the expected items';
    end if;
end $$;
