-- ============================================================
--  Elsewedy Electric · Procurement & Supplier Portal
--  Core schema (Team Nexora)
--
--  Every business table keeps:
--    * real columns for what the database must understand
--      (ids, status, money, ownership, visibility) — used by
--      security rules, triggers, reports and indexes;
--    * a `payload` jsonb with the full record the UI works with
--      (history, specs, notes...), so screens keep working as-is.
-- ============================================================

-- ---------- users & roles ----------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text unique not null,
  full_name   text not null default '',
  role        text not null check (role in ('employee', 'manager', 'supplier')),
  company     text,
  department  text,
  phone       text,
  created_at  timestamptz not null default now()
);
comment on table public.profiles is 'One row per login. role decides what the person can see and do.';

-- role of the signed-in user (used inside security policies)
create or replace function public.my_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid();
$$;

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select role in ('employee', 'manager') from public.profiles where id = auth.uid()), false);
$$;

-- new auth user -> profile row, filled from sign-up metadata
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, role, company, department, phone)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)),
    coalesce(new.raw_user_meta_data ->> 'role', 'employee'),
    new.raw_user_meta_data ->> 'company',
    new.raw_user_meta_data ->> 'department',
    new.raw_user_meta_data ->> 'phone'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- purchase requests ----------
create table public.purchase_requests (
  id                    text primary key,                 -- e.g. PR-2026-1048
  title                 text not null default '',
  category              text,
  status                text not null default 'Draft',
  priority              text,
  department            text,
  cost                  numeric(14, 2) not null default 0,
  required_date         date,
  visible_to_suppliers  boolean not null default false,
  created_by            uuid references public.profiles (id) on delete set null default auth.uid(),
  payload               jsonb not null default '{}'::jsonb,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index purchase_requests_status_idx on public.purchase_requests (status);
create index purchase_requests_visible_idx on public.purchase_requests (visible_to_suppliers) where visible_to_suppliers;

-- ---------- supplier quotations ----------
create table public.quotations (
  id            text primary key,                         -- e.g. QT-2026-xxxxx
  request_id    text references public.purchase_requests (id) on delete cascade,
  supplier_id   uuid references public.profiles (id) on delete set null default auth.uid(),
  supplier_name text,
  status        text not null default 'Submitted',
  total         numeric(14, 2) not null default 0,
  currency      text not null default 'EGP',
  file_path     text,                                     -- PDF in storage bucket quotation-files
  payload       jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index quotations_request_idx on public.quotations (request_id);
create index quotations_supplier_idx on public.quotations (supplier_id);

-- ---------- purchase orders ----------
create table public.purchase_orders (
  id             text primary key,                        -- e.g. PO-2026-xxxxx
  quotation_id   text references public.quotations (id) on delete set null,
  request_id     text references public.purchase_requests (id) on delete set null,
  supplier_id    uuid references public.profiles (id) on delete set null,
  supplier_email text,
  status         text not null default 'Awaiting Supplier Confirmation',
  total          numeric(14, 2) not null default 0,
  currency       text not null default 'EGP',
  payload        jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index purchase_orders_supplier_idx on public.purchase_orders (supplier_id);
create index purchase_orders_quotation_idx on public.purchase_orders (quotation_id);
create index purchase_orders_request_idx on public.purchase_orders (request_id);
create index purchase_requests_created_by_idx on public.purchase_requests (created_by);

-- ---------- audit log ----------
create table public.audit_log (
  id           bigint generated always as identity primary key,
  at           timestamptz not null default now(),
  actor_id     uuid,
  actor_email  text,
  actor_role   text,
  entity       text not null,          -- request | quotation | order
  entity_id    text not null,
  action       text not null,          -- created | status_changed | updated | deleted
  from_status  text,
  to_status    text,
  summary      text
);
create index audit_log_entity_idx on public.audit_log (entity, entity_id);
create index audit_log_at_idx on public.audit_log (at desc);
comment on table public.audit_log is 'Written only by triggers. Nobody can edit or delete history.';
