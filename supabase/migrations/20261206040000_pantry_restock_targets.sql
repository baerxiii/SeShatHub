-- Apply after the Pantry storage locations migration.
begin;

create table public.pantry_restock_targets (
    user_id uuid not null references auth.users(id) on delete cascade,
    household_id uuid references public.pantry_households(id) on delete cascade,
    name_key text not null,
    unit_key text not null default '',
    barcode text not null default '',
    target_quantity numeric not null check (target_quantity > 0 and target_quantity < 'Infinity'::numeric),
    unique nulls not distinct (user_id, household_id, name_key, unit_key, barcode)
);

alter table public.pantry_restock_targets enable row level security;
create policy "Users manage accessible pantry restock targets"
    on public.pantry_restock_targets for all to authenticated
    using (public.pantry_can_access(user_id, household_id))
    with check (public.pantry_can_access(user_id, household_id));
grant select, insert, update, delete on public.pantry_restock_targets to authenticated;

commit;
