create table public.habit_definitions (
    user_id uuid not null references auth.users(id) on delete cascade,
    category text not null check (length(category) between 1 and 80),
    name text not null check (length(trim(name)) between 1 and 80),
    unit text not null default '' check (length(unit) <= 30),
    step numeric not null default 1 check (step > 0),
    goal numeric check (goal >= 0),
    goal_direction text not null default 'at_least' check (goal_direction in ('at_least', 'at_most')),
    archived boolean not null default false,
    primary key (user_id, category)
);

alter table public.habit_definitions enable row level security;

create policy "Users manage their own habit definitions"
    on public.habit_definitions for all to authenticated
    using (auth.uid() = user_id)
    with check (auth.uid() = user_id);

grant select, insert, update, delete on public.habit_definitions to authenticated;
