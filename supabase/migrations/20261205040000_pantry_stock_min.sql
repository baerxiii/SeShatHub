alter table public.pantry_stock
    add column min_quantity numeric not null default 0 check (min_quantity >= 0);
