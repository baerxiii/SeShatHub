-- Run against an isolated database after all Pantry migrations.
begin;
insert into auth.users(id) values ('00000000-0000-0000-0000-000000000091');
insert into public.pantry_lists(id, user_id, name) values
    ('10000000-0000-0000-0000-000000000091', '00000000-0000-0000-0000-000000000091', 'List');
insert into public.pantry_items(id, user_id, list_id, name, checked, appearance) values
    ('20000000-0000-0000-0000-000000000091', '00000000-0000-0000-0000-000000000091',
     '10000000-0000-0000-0000-000000000091', 'Milk', true, '{"barcode":"123456789012","emoji":"🥛"}'),
    ('20000000-0000-0000-0000-000000000092', '00000000-0000-0000-0000-000000000091',
     '10000000-0000-0000-0000-000000000091', 'Milk', true, '{"barcode":"999999999999","emoji":"📦"}');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000091', true);
select public.pantry_finish_trip_v2(
    '30000000-0000-0000-0000-000000000091', '10000000-0000-0000-0000-000000000091',
    array['20000000-0000-0000-0000-000000000091'::uuid, '20000000-0000-0000-0000-000000000092'::uuid],
    null, null,
    '[{"source_id":"20000000-0000-0000-0000-000000000091","name":"Milk","quantity":1},{"source_id":"20000000-0000-0000-0000-000000000092","name":"Milk","quantity":1},{"source_id":null,"name":"Extra","quantity":1}]',
    null, null);
do $$
begin
    if (select count(*) from public.pantry_stock where user_id = '00000000-0000-0000-0000-000000000091' and name = 'Milk') <> 2
       or not exists (select 1 from public.pantry_stock where user_id = '00000000-0000-0000-0000-000000000091' and appearance->>'barcode' = '123456789012' and appearance->>'emoji' = '🥛')
       or not exists (select 1 from public.pantry_stock where user_id = '00000000-0000-0000-0000-000000000091' and appearance->>'barcode' = '999999999999' and appearance->>'emoji' = '📦')
       or not exists (select 1 from public.pantry_stock where user_id = '00000000-0000-0000-0000-000000000091' and name = 'Extra' and appearance = '{}'::jsonb)
       or (select count(*) from public.pantry_trip_items where user_id = '00000000-0000-0000-0000-000000000091' and appearance ? 'barcode') <> 2 then
        raise exception 'Checkout did not preserve distinct item appearances';
    end if;
end $$;
insert into public.pantry_items(id, user_id, list_id, name, checked, appearance) values
    ('20000000-0000-0000-0000-000000000093', '00000000-0000-0000-0000-000000000091',
     '10000000-0000-0000-0000-000000000091', 'Milk', true, '{"barcode":"123456789012","emoji":"📦"}');
select public.pantry_finish_trip_v2(
    '30000000-0000-0000-0000-000000000092', '10000000-0000-0000-0000-000000000091',
    array['20000000-0000-0000-0000-000000000093'::uuid], null, null,
    '[{"source_id":"20000000-0000-0000-0000-000000000093","name":"Milk","quantity":2}]',
    null, null);
do $$
begin
    if not exists (select 1 from public.pantry_stock
        where user_id = '00000000-0000-0000-0000-000000000091' and appearance->>'barcode' = '123456789012' and appearance->>'emoji' = '🥛' and quantity = 3)
       or (select count(*) from public.pantry_stock where user_id = '00000000-0000-0000-0000-000000000091' and name = 'Milk') <> 2 then
        raise exception 'Matching product was not merged without replacing the existing appearance';
    end if;
end $$;
rollback;
