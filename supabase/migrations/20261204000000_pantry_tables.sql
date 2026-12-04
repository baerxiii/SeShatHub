-- Initial Pantry schema. If you already ran the SQL provided in chat, do not run it again.
begin;
create table public.pantry_lists (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
    name text not null check (length(trim(name)) between 1 and 120),
    created_at timestamptz not null default now(),
    unique (id, user_id)
);
create table public.pantry_items (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
    list_id uuid not null,
    name text not null check (length(trim(name)) between 1 and 200),
    quantity numeric not null default 1 check (quantity > 0),
    unit text not null default '',
    checked boolean not null default false,
    created_at timestamptz not null default now(),
    foreign key (list_id, user_id) references public.pantry_lists(id, user_id) on delete cascade
);
create table public.pantry_trips (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
    list_name text not null,
    total numeric(12,2) check (total >= 0),
    receipt_path text,
    completed_at timestamptz not null default now(),
    unique (id, user_id),
    check (receipt_path is null or split_part(receipt_path, '/', 1) = user_id::text)
);
create table public.pantry_trip_items (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
    trip_id uuid not null,
    name text not null check (length(trim(name)) between 1 and 200),
    quantity numeric not null default 1 check (quantity > 0),
    unit text not null default '',
    line_total numeric(12,2) check (line_total >= 0),
    foreign key (trip_id, user_id) references public.pantry_trips(id, user_id) on delete cascade
);
create index pantry_items_list_idx on public.pantry_items(list_id, created_at);
create index pantry_trips_user_idx on public.pantry_trips(user_id, completed_at desc);
create index pantry_trip_items_trip_idx on public.pantry_trip_items(trip_id);
alter table public.pantry_lists enable row level security;
alter table public.pantry_items enable row level security;
alter table public.pantry_trips enable row level security;
alter table public.pantry_trip_items enable row level security;
create policy "Users manage their pantry lists" on public.pantry_lists for all to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "Users manage their pantry items" on public.pantry_items for all to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "Users manage their pantry trips" on public.pantry_trips for all to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "Users manage their pantry trip items" on public.pantry_trip_items for all to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.pantry_lists, public.pantry_items,
    public.pantry_trips, public.pantry_trip_items to authenticated;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pantry-receipts', 'pantry-receipts', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp']);
create policy "Users upload their pantry receipts" on storage.objects for insert to authenticated
    with check (bucket_id = 'pantry-receipts' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "Users read their pantry receipts" on storage.objects for select to authenticated
    using (bucket_id = 'pantry-receipts' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "Users delete their pantry receipts" on storage.objects for delete to authenticated
    using (bucket_id = 'pantry-receipts' and (storage.foldername(name))[1] = auth.uid()::text);
commit;
