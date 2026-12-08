begin;
insert into auth.users(id) values
 ('00000000-0000-0000-0000-000000000101'),
 ('00000000-0000-0000-0000-000000000102'),
 ('00000000-0000-0000-0000-000000000103');
insert into public.pantry_households(id,owner_id,name) values
 ('10000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000101','Home');
insert into public.pantry_household_members(household_id,user_id) values
 ('10000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000101'),
 ('10000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000102');
insert into public.pantry_stock(id,user_id,household_id,name,quantity) values
 ('20000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000101',null,'Rice',3),
 ('20000000-0000-0000-0000-000000000102','00000000-0000-0000-0000-000000000101','10000000-0000-0000-0000-000000000101','Soup',2);
update public.pantry_stock set appearance='{"photo_path":"00000000-0000-0000-0000-000000000101/soup.jpg"}'
where name='Soup';
insert into public.pantry_stock(user_id,name,quantity,frozen_on,portion_label) values
 ('00000000-0000-0000-0000-000000000101','Frozen peas',5,current_date,''),
 ('00000000-0000-0000-0000-000000000101','Leftovers',6,null,'Two portions');
insert into public.pantry_trips(id,user_id,list_name) values
 ('40000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000101','Shopping');
insert into public.pantry_trip_items(trip_id,user_id,name,quantity) values
 ('40000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000101','Frozen peas',1),
 ('40000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000101','Leftovers',1);
do $$
begin
 if (select count(*) from public.pantry_stock where name in ('Frozen peas','Leftovers')) <> 4
    or not exists(select 1 from public.pantry_stock where name='Frozen peas' and frozen_on=current_date and quantity=5)
    or not exists(select 1 from public.pantry_stock where name='Leftovers' and portion_label='Two portions' and quantity=6) then
  raise exception 'Checkout mixed new purchases with frozen or labelled stock';
 end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000101',true);
select public.pantry_edit_stock('30000000-0000-0000-0000-000000000101','20000000-0000-0000-0000-000000000101',2,false,3);
-- The same immutable request can be retried after a lost response.
select public.pantry_edit_stock('30000000-0000-0000-0000-000000000101','20000000-0000-0000-0000-000000000101',2,false,3);
select public.pantry_undo_stock('30000000-0000-0000-0000-000000000101');
select public.pantry_undo_stock('30000000-0000-0000-0000-000000000101');
do $$
begin
 if (select quantity from public.pantry_stock where name='Rice') <> 3 then raise exception 'Undo or retry failed'; end if;
 begin
  perform public.pantry_edit_stock('30000000-0000-0000-0000-000000000109','20000000-0000-0000-0000-000000000101',1,false,99);
  raise exception 'Stale edit accepted';
 exception when raise_exception then if sqlerrm='Stale edit accepted' then raise; end if; end;
end $$;
select public.pantry_edit_stock('30000000-0000-0000-0000-000000000102','20000000-0000-0000-0000-000000000101',null,true,3);
select public.pantry_undo_stock('30000000-0000-0000-0000-000000000102');
select public.pantry_edit_stock('30000000-0000-0000-0000-000000000103','20000000-0000-0000-0000-000000000101',2,false,3);
update public.pantry_stock set quantity=4 where name='Rice';
do $$
begin
 begin
  perform public.pantry_undo_stock('30000000-0000-0000-0000-000000000103');
  raise exception 'Undo overwrote a newer change';
 exception when raise_exception then if sqlerrm='Undo overwrote a newer change' then raise; end if; end;
 if (select quantity from public.pantry_stock where name='Rice') <> 4 then raise exception 'Newer quantity lost'; end if;
 begin
  perform public.pantry_put_away('[{"id":"20000000-0000-0000-0000-000000000101","quantity":4,"location":"Pantry"},{"id":"20000000-0000-0000-0000-000000000102","quantity":99,"location":"Freezer"}]');
  raise exception 'Stale put-away accepted';
 exception when raise_exception then if sqlerrm='Stale put-away accepted' then raise; end if; end;
 if exists(select 1 from public.pantry_stock where storage_location <> '') then raise exception 'Partial put-away persisted'; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000102',true);
select public.pantry_put_away('[{"id":"20000000-0000-0000-0000-000000000102","quantity":2,"location":"Freezer"}]');
select public.pantry_edit_stock('30000000-0000-0000-0000-000000000104','20000000-0000-0000-0000-000000000102',1,false,2);
select public.pantry_undo_stock('30000000-0000-0000-0000-000000000104');
select public.pantry_edit_stock('30000000-0000-0000-0000-000000000106','20000000-0000-0000-0000-000000000102',null,true,2);
select public.pantry_undo_stock('30000000-0000-0000-0000-000000000106');
do $$
begin
 if not exists(select 1 from public.pantry_stock where name='Soup' and quantity=2 and storage_location='Freezer'
    and appearance->>'photo_path'='00000000-0000-0000-0000-000000000101/soup.jpg') then raise exception 'Shared access or deleted photo restoration failed'; end if;
 begin
  perform public.pantry_edit_stock('30000000-0000-0000-0000-000000000105','20000000-0000-0000-0000-000000000101',0,false,4);
  raise exception 'Member edited owner personal stock';
 exception when raise_exception then if sqlerrm='Member edited owner personal stock' then raise; end if; end;
 begin
  perform public.pantry_undo_stock('30000000-0000-0000-0000-000000000103');
  raise exception 'Member used another actor undo';
 exception when raise_exception then if sqlerrm='Member used another actor undo' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000103',true);
do $$
begin
 begin
  perform public.pantry_put_away('[{"id":"20000000-0000-0000-0000-000000000102","quantity":2,"location":"Pantry"}]');
  raise exception 'Outsider put away shared stock';
 exception when raise_exception then if sqlerrm='Outsider put away shared stock' then raise; end if; end;
end $$;
insert into public.seshat_hub_recipes(user_id,recipe_type,title,ingredients,servings,ingredient_rows)
values ('00000000-0000-0000-0000-000000000103','food','Soup','Original text',4,'[{"name":"Beans","quantity":2,"unit":"cups"},{"name":"Salt","quantity":null,"unit":""}]');
do $$
begin
 begin
  update public.seshat_hub_recipes set ingredient_rows='[{"name":"Beans","quantity":-1,"unit":"cups"}]';
  raise exception 'Negative ingredient accepted';
 exception when check_violation then null; end;
 begin
  update public.seshat_hub_recipes set servings=null;
  raise exception 'Structured recipe without servings accepted';
 exception when check_violation then null; end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000102',true);
select public.pantry_edit_stock('30000000-0000-0000-0000-000000000107','20000000-0000-0000-0000-000000000102',1,false,2);
reset role;
delete from public.pantry_household_members where user_id='00000000-0000-0000-0000-000000000102';
update public.pantry_stock_undo set created_at=now()-interval '25 hours' where id='30000000-0000-0000-0000-000000000103';
set local role authenticated;
do $$
begin
 begin
  perform public.pantry_undo_stock('30000000-0000-0000-0000-000000000107');
  raise exception 'Removed member restored shared inventory';
 exception when raise_exception then if sqlerrm <> 'Inventory is no longer accessible' then raise; end if; end;
 if has_table_privilege('authenticated','public.pantry_stock_undo','INSERT')
    or has_table_privilege('anon','public.pantry_stock_undo','TRUNCATE') then raise exception 'Undo snapshots exposed'; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000101',true);
do $$
begin
 begin
  perform public.pantry_undo_stock('30000000-0000-0000-0000-000000000103');
  raise exception 'Expired undo accepted';
 exception when raise_exception then if sqlerrm <> 'Undo has expired (24 hours)' then raise; end if; end;
end $$;
rollback;
