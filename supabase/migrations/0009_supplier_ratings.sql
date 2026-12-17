-- 0009: supplier ratings. After an order is received, employees and the admin rate the
-- supplier on what actually arrived. The ratings feed the supplier leaderboard and the risk sheet.

create table if not exists public.supplier_ratings (
  id uuid primary key default gen_random_uuid(),
  order_id text not null references public.purchase_orders(id) on delete cascade,
  supplier_id uuid,
  supplier_name text not null,
  product text,
  rated_by uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  rater_name text,
  rater_role text,
  stars int not null check (stars between 1 and 5),
  quality int not null check (quality between 1 and 5),
  on_time int not null check (on_time between 1 and 5),
  comment text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (order_id, rated_by)
);
create index if not exists supplier_ratings_supplier_idx on public.supplier_ratings (lower(supplier_name));

-- the server fills in who rated what, from the order itself (no spoofing the supplier or the rater)
create or replace function public.rating_rules()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  o record;
  me record;
begin
  select id, status, supplier_id, payload into o from public.purchase_orders where id = new.order_id;
  if o.id is null then raise exception 'Order not found'; end if;
  if o.status not in ('Received / Completed', 'Delivered') then
    raise exception 'You can rate a supplier once the order has been delivered';
  end if;
  select id, role, full_name into me from public.profiles where id = auth.uid();
  if me.id is null or me.role not in ('employee', 'manager') then
    raise exception 'Only Elsewedy staff can rate suppliers';
  end if;
  new.rated_by := me.id;
  new.rater_name := me.full_name;
  new.rater_role := me.role;
  new.supplier_id := o.supplier_id;
  new.supplier_name := coalesce(nullif(o.payload ->> 'supplierName', ''), 'Supplier');
  new.product := coalesce(nullif(o.payload ->> 'product', ''), new.product);
  new.updated_at := now();
  if tg_op = 'UPDATE' then new.created_at := old.created_at; end if;
  return new;
end;
$$;

drop trigger if exists rating_rules on public.supplier_ratings;
create trigger rating_rules before insert or update on public.supplier_ratings
  for each row execute function public.rating_rules();

create or replace function public.rating_notify()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.supplier_id is not null then
    perform public.notify_user(new.supplier_id, 'New rating: ' || new.stars || '★',
      coalesce(new.product, 'Your delivery') || ' · ' || new.order_id || coalesce(' · "' || left(new.comment, 80) || '"', ''),
      'orders', new.order_id);
  end if;
  return null;
end;
$$;

drop trigger if exists rating_notify on public.supplier_ratings;
create trigger rating_notify after insert on public.supplier_ratings
  for each row execute function public.rating_notify();

alter table public.supplier_ratings enable row level security;

drop policy if exists "read ratings" on public.supplier_ratings;
create policy "read ratings" on public.supplier_ratings for select to authenticated
  using ((select public.is_staff()) or supplier_id = (select auth.uid()));

drop policy if exists "staff rate" on public.supplier_ratings;
create policy "staff rate" on public.supplier_ratings for insert to authenticated
  with check ((select public.is_staff()) and rated_by = (select auth.uid()));

drop policy if exists "edit own rating" on public.supplier_ratings;
create policy "edit own rating" on public.supplier_ratings for update to authenticated
  using (rated_by = (select auth.uid())) with check (rated_by = (select auth.uid()));

drop policy if exists "delete own rating" on public.supplier_ratings;
create policy "delete own rating" on public.supplier_ratings for delete to authenticated
  using (rated_by = (select auth.uid()));

revoke execute on function public.rating_rules() from public, anon, authenticated;
revoke execute on function public.rating_notify() from public, anon, authenticated;

-- live updates for the leaderboard
do $$ begin
  alter publication supabase_realtime add table public.supplier_ratings;
exception when duplicate_object then null; end $$;
