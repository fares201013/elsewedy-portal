-- Volt Negotiator: new tables only. No existing trigger, policy or table is changed.
-- All writes go through the `ai` Edge Function (service role); users can only read.
create table public.quote_negotiations (
  id uuid primary key default gen_random_uuid(),
  quotation_id text not null unique references public.quotations(id) on delete cascade,
  request_id text references public.purchase_requests(id) on delete cascade,
  supplier_id uuid references public.profiles(id) on delete set null,
  started_by uuid references public.profiles(id) on delete set null,
  status text not null default 'awaiting_supplier'
    check (status in ('awaiting_supplier','supplier_countered','accepted','declined','resubmitted','closed')),
  round int not null default 1 check (round between 1 and 3),
  original jsonb not null,          -- supplier's first offer: price, deliveryDays, warrantyMonths
  offer jsonb,                      -- latest offer from Elsewedy (what the supplier sees)
  counter jsonb,                    -- latest counter from the supplier
  agreed jsonb,                     -- agreed terms once the supplier accepts
  history jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index quote_negotiations_supplier_idx on public.quote_negotiations(supplier_id);
create index quote_negotiations_request_idx on public.quote_negotiations(request_id);

-- Volt's reasoning for each offer: staff only, because it may mention other suppliers' prices.
create table public.quote_negotiation_notes (
  id bigint generated always as identity primary key,
  negotiation_id uuid not null references public.quote_negotiations(id) on delete cascade,
  round int not null,
  reasons jsonb,
  source text not null default 'manual' check (source in ('volt','manual')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index quote_negotiation_notes_neg_idx on public.quote_negotiation_notes(negotiation_id);

alter table public.quote_negotiations enable row level security;
alter table public.quote_negotiation_notes enable row level security;

-- Staff see every negotiation; a supplier sees only his own. No insert/update/delete policies.
create policy "read negotiations" on public.quote_negotiations for select to authenticated
  using ((select public.is_staff()) or supplier_id = (select auth.uid()));
create policy "staff read negotiation notes" on public.quote_negotiation_notes for select to authenticated
  using ((select public.is_staff()));

revoke insert, update, delete on public.quote_negotiations from anon, authenticated;
revoke insert, update, delete on public.quote_negotiation_notes from anon, authenticated;
revoke all on public.quote_negotiations from anon;
revoke all on public.quote_negotiation_notes from anon;

alter publication supabase_realtime add table public.quote_negotiations;
