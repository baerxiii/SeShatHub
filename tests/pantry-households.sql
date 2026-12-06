-- Run in an isolated database after all Pantry migrations.
begin;
insert into auth.users(id, email, email_confirmed_at) values
    ('00000000-0000-0000-0000-000000000071', 'owner@example.test', now()),
    ('00000000-0000-0000-0000-000000000072', 'member@example.test', now()),
    ('00000000-0000-0000-0000-000000000073', 'other@example.test', now());
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000071', true);
select public.pantry_create_household('Home');
insert into public.pantry_lists(id, user_id, name) values
    ('10000000-0000-0000-0000-000000000071', auth.uid(), 'Private list'),
    ('10000000-0000-0000-0000-000000000072', auth.uid(), 'Shared list');
insert into public.pantry_items(id, user_id, list_id, name, checked, appearance) values
    ('20000000-0000-0000-0000-000000000071', auth.uid(), '10000000-0000-0000-0000-000000000072',
     'Shared milk', true, '{"photo_path":"00000000-0000-0000-0000-000000000071/shared.jpg"}');
insert into storage.objects(bucket_id, name) values
    ('pantry-item-photos', '00000000-0000-0000-0000-000000000071/shared.jpg'),
    ('pantry-item-photos', '00000000-0000-0000-0000-000000000071/private.jpg');
update public.pantry_lists set household_id = (select id from public.pantry_my_household())
where id = '10000000-0000-0000-0000-000000000072';
insert into public.pantry_stock(id, user_id, household_id, name, quantity, best_before, expiry_timezone)
values ('30000000-0000-0000-0000-000000000071', auth.uid(),
        (select id from public.pantry_my_household()), 'Shared dated milk', 1, current_date + 7, 'UTC');
insert into public.pantry_stock(user_id, name, quantity) values (auth.uid(), 'Private stock', 1);
select public.pantry_invite_household((select id from public.pantry_my_household()), 'member@example.test');
select set_config('test.invitation', (select id::text from public.pantry_sent_invitations((select id from public.pantry_my_household()))), true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000073', true);
do $$ begin
    if exists (select 1 from public.pantry_pending_invitations()) then
        raise exception 'Unrelated user can see invitations';
    end if;
    begin
        perform public.pantry_respond_invitation(current_setting('test.invitation')::uuid, true);
        raise exception 'Unrelated user accepted invitation';
    exception when raise_exception then
        if sqlerrm <> 'Invitation not found' then raise; end if;
    end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000072', true);
select public.pantry_respond_invitation((select id from public.pantry_pending_invitations()), true);
do $$
begin
    if (select count(*) from public.pantry_lists) <> 1
       or not exists (select 1 from public.pantry_items where name = 'Shared milk')
       or exists (select 1 from public.pantry_stock where name = 'Private stock')
       or not exists (select 1 from storage.objects where name like '%/shared.jpg')
       or exists (select 1 from storage.objects where name like '%/private.jpg')
       or not exists (select 1 from public.push_reminders where item_id = '30000000-0000-0000-0000-000000000071') then
        raise exception 'Shared access, private isolation or member reminder failed';
    end if;
    begin
        update public.pantry_lists set household_id = null, user_id = auth.uid()
        where id = '10000000-0000-0000-0000-000000000072';
        raise exception 'Member moved shared list private';
    exception when raise_exception then
        if sqlerrm <> 'Only the household owner can move shared data to personal' then raise; end if;
    end;
    begin
        update public.pantry_stock set household_id = null, user_id = auth.uid()
        where id = '30000000-0000-0000-0000-000000000071';
        raise exception 'Member moved shared stock private';
    exception when raise_exception then
        if sqlerrm <> 'Only the household owner can move shared data to personal' then raise; end if;
    end;
    begin
        update public.pantry_items set appearance = '{"photo_path":"00000000-0000-0000-0000-000000000071/private.jpg"}'
        where id = '20000000-0000-0000-0000-000000000071';
        raise exception 'Member forged a private photo reference';
    exception when raise_exception then
        if sqlerrm <> 'Photo is not available to this user' then raise; end if;
    end;
end $$;
insert into public.pantry_lists(id, user_id, name) values
    ('10000000-0000-0000-0000-000000000073', auth.uid(), 'Member list');
insert into public.pantry_items(id, user_id, list_id, name) values
    ('20000000-0000-0000-0000-000000000073', auth.uid(), '10000000-0000-0000-0000-000000000073', 'Tea');
update public.pantry_lists
set household_id = (select id from public.pantry_my_household()),
    user_id = (select owner_id from public.pantry_my_household())
where id = '10000000-0000-0000-0000-000000000073';
do $$ begin
    if not exists (select 1 from public.pantry_items where id = '20000000-0000-0000-0000-000000000073'
        and user_id = '00000000-0000-0000-0000-000000000071') then
        raise exception 'Sharing list did not retain its items';
    end if;
end $$;
insert into storage.objects(bucket_id, name) values
    ('pantry-receipts', '00000000-0000-0000-0000-000000000072/40000000-0000-0000-0000-000000000071/receipt.jpg');
select public.pantry_finish_trip_v2(
    '40000000-0000-0000-0000-000000000071', '10000000-0000-0000-0000-000000000072',
    array['20000000-0000-0000-0000-000000000071'::uuid], null,
    '00000000-0000-0000-0000-000000000072/40000000-0000-0000-0000-000000000071/receipt.jpg',
    '[{"source_id":"20000000-0000-0000-0000-000000000071","name":"Shared milk","quantity":1}]',
    null, null);
do $$ begin
    if not exists (select 1 from public.pantry_stock where name = 'Shared milk' and household_id is not null)
       or exists (select 1 from public.pantry_items where id = '20000000-0000-0000-0000-000000000071') then
        raise exception 'Shared checkout did not transfer to shared stock';
    end if;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000071', true);
do $$ begin
    if not exists (select 1 from storage.objects where bucket_id = 'pantry-receipts'
        and name = '00000000-0000-0000-0000-000000000072/40000000-0000-0000-0000-000000000071/receipt.jpg') then
        raise exception 'Household owner cannot read shared checkout receipt';
    end if;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000072', true);
select public.pantry_remove_member((select id from public.pantry_my_household()), auth.uid());
do $$ begin
    if exists (select 1 from public.pantry_lists)
       or exists (select 1 from storage.objects where name like '%/shared.jpg')
       or exists (select 1 from public.push_reminders where item_id = '30000000-0000-0000-0000-000000000071') then
        raise exception 'Leaving did not revoke access and reminders';
    end if;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000073', true);
do $$ begin
    if exists (select 1 from public.pantry_lists) or exists (select 1 from public.pantry_stock)
       or exists (select 1 from storage.objects where bucket_id = 'pantry-receipts') then
        raise exception 'Unrelated user can see household data';
    end if;
end $$;
rollback;
