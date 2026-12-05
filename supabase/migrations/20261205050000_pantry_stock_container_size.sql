alter table public.pantry_stock
    add column container_size text not null default ''
    check (length(container_size) <= 80);
