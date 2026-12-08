-- Apply after the Pantry household migration.
begin;

create table public.pantry_meal_plans (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    household_id uuid references public.pantry_households(id) on delete cascade,
    week_start date not null check (extract(isodow from week_start) = 1),
    slots jsonb not null default '{}'::jsonb
        check (jsonb_typeof(slots) = 'object' and jsonb_array_length(jsonb_path_query_array(slots, '$.*')) <= 21),
    updated_at timestamptz not null default now(),
    unique nulls not distinct (user_id, household_id, week_start)
);

alter table public.pantry_meal_plans enable row level security;
create policy "Users manage accessible pantry meal plans"
    on public.pantry_meal_plans for all to authenticated
    using (public.pantry_can_access(user_id, household_id))
    with check (public.pantry_can_access(user_id, household_id));
grant select, insert, update, delete on public.pantry_meal_plans to authenticated;

commit;
