create table public.soda_logs (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    drink_type text not null check (length(trim(drink_type)) between 1 and 80),
    amount_oz numeric not null check (amount_oz > 0),
    sugar_g numeric check (sugar_g >= 0),
    caffeine_mg numeric check (caffeine_mg >= 0),
    logged_at timestamptz not null default now()
);

create index soda_logs_user_time_idx on public.soda_logs (user_id, logged_at desc);
alter table public.soda_logs enable row level security;
create policy "Users manage their own soda logs"
    on public.soda_logs for all to authenticated
    using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id);
grant select, insert, update, delete on public.soda_logs to authenticated;

create table public.soda_settings (
    user_id uuid primary key references auth.users(id) on delete cascade,
    daily_limit_oz numeric check (daily_limit_oz >= 0)
);
alter table public.soda_settings enable row level security;
create policy "Users manage their own soda settings"
    on public.soda_settings for all to authenticated
    using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id);
grant select, insert, update, delete on public.soda_settings to authenticated;
