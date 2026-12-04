-- Run after pantry-checkout.sql and the pricing migration in an isolated database.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
insert into public.pantry_items (id, user_id, list_id, name, checked, quantity)
values ('20000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001',
        '10000000-0000-0000-0000-000000000001', '12 pack pop', true, 2);
select public.pantry_finish_trip_v2(
    '30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001',
    array['20000000-0000-0000-0000-000000000003'::uuid], 20, null,
    '[{"source_id":"20000000-0000-0000-0000-000000000003","name":"12 pack pop","quantity":2,"line_total":"16.00","package_type":"pack","package_count":12,"size_value":355,"size_unit":"mL","tax_class":"gst_pst","deposit_containers":12}]',
    1.92, 2.40);
select public.pantry_finish_trip_v2(
    '30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001',
    array['20000000-0000-0000-0000-000000000003'::uuid], 20, null,
    '[{"source_id":"20000000-0000-0000-0000-000000000003","name":"12 pack pop","quantity":2}]',
    1.92, 2.40);
do $$
begin
    if not exists (
        select 1 from public.pantry_price_memory where name_key = '12 pack pop'
          and estimated_unit_price = 8 and tax_class = 'gst_pst'
          and package_count = 12 and size_value = 355 and deposit_containers = 12
    ) then raise exception 'Reviewed price or package was not remembered'; end if;
    if not exists (select 1 from public.pantry_trips where id = '30000000-0000-0000-0000-000000000002'
        and tax_paid = 1.92 and deposit_paid = 2.40)
        or (select count(*) from public.pantry_trip_items where trip_id = '30000000-0000-0000-0000-000000000002') <> 1
    then raise exception 'Receipt totals or retry are incorrect'; end if;
end $$;
insert into public.pantry_items (id, user_id, list_id, name, checked)
values ('20000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000001',
        '10000000-0000-0000-0000-000000000001', 'Milk carton', true);
select public.pantry_finish_trip_v2(
    '30000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001',
    array['20000000-0000-0000-0000-000000000004'::uuid], null, null,
    '[{"source_id":"20000000-0000-0000-0000-000000000004","name":"Milk carton","quantity":1,"line_total":null,"tax_class":"exempt"}]',
    null, null);
do $$
begin
    if not exists (select 1 from public.pantry_price_memory where name_key = 'milk carton'
        and estimated_unit_price is null and tax_class = 'exempt') then
        raise exception 'Reviewed tax without a price was not remembered';
    end if;
end $$;
