-- Overrides are specific to both the item name and the shopping province.
create table public.pantry_deposit_overrides (
    user_id uuid not null references auth.users(id) on delete cascade,
    region text not null check (region in ('AB','BC','MB','NB','NL','NS','NT','NU','ON','PE','QC','SK','YT')),
    name_key text not null check (length(name_key) between 1 and 200),
    rate numeric(8,2) not null check (rate >= 0 and rate <= 100),
    primary key (user_id, region, name_key)
);
alter table public.pantry_deposit_overrides enable row level security;
create policy "Users manage their pantry deposit overrides" on public.pantry_deposit_overrides
    for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.pantry_deposit_overrides to authenticated;
