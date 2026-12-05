-- Items currently stocked in the household pantry.
begin;
create table public.pantry_stock (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
    name text not null check (length(trim(name)) between 1 and 200),
    quantity numeric not null default 1 check (quantity >= 0),
    unit text not null default '',
    created_at timestamptz not null default now()
);
create index pantry_stock_user_idx on public.pantry_stock(user_id, created_at);
alter table public.pantry_stock enable row level security;
create policy "Users manage their pantry stock" on public.pantry_stock for all to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.pantry_stock to authenticated;
commit;
