-- ============================================================
--  Business rules, audit trail and row level security
-- ============================================================

-- ---------- keep updated_at fresh ----------
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger purchase_requests_touch before update on public.purchase_requests
  for each row execute function public.touch_updated_at();
create trigger quotations_touch before update on public.quotations
  for each row execute function public.touch_updated_at();
create trigger purchase_orders_touch before update on public.purchase_orders
  for each row execute function public.touch_updated_at();

-- ---------- business rules enforced by the server ----------
-- 1. a quotation always belongs to the supplier who submits it
-- 2. a purchase order is linked to the supplier account by e-mail
-- 3. only staff can mark an order as received / completed
create or replace function public.quotation_rules()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' and public.my_role() = 'supplier' then
    new.supplier_id := auth.uid();
  end if;
  if tg_op = 'UPDATE' and public.my_role() = 'supplier' then
    new.supplier_id := old.supplier_id;            -- suppliers cannot re-assign ownership
    if new.status in ('Accepted', 'Rejected') and new.status is distinct from old.status then
      raise exception 'Only Elsewedy staff can accept or reject a quotation';
    end if;
  end if;
  return new;
end;
$$;

create trigger quotations_rules before insert or update on public.quotations
  for each row execute function public.quotation_rules();

create or replace function public.order_rules()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.supplier_id is null and new.supplier_email is not null then
    select id into new.supplier_id from public.profiles where lower(email) = lower(new.supplier_email);
  end if;
  if new.supplier_id is null and new.quotation_id is not null then
    select supplier_id into new.supplier_id from public.quotations where id = new.quotation_id;
  end if;
  if public.my_role() = 'supplier' then
    if tg_op = 'INSERT' then
      raise exception 'Purchase orders are issued by Elsewedy staff only';
    end if;
    new.supplier_id := old.supplier_id;
    if (new.status ilike '%received%' or new.status ilike '%completed%') and new.status is distinct from old.status then
      raise exception 'Only an Elsewedy employee can confirm receipt of an order';
    end if;
  end if;
  return new;
end;
$$;

create trigger purchase_orders_rules before insert or update on public.purchase_orders
  for each row execute function public.order_rules();

-- ---------- audit trail (one generic trigger for all three tables) ----------
create or replace function public.write_audit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_entity text := case tg_table_name
    when 'purchase_requests' then 'request'
    when 'quotations' then 'quotation'
    else 'order' end;
  v_action text;
  v_from text;
  v_to text;
  v_id text;
  v_email text;
  v_role text;
begin
  select email, role into v_email, v_role from public.profiles where id = auth.uid();

  if tg_op = 'INSERT' then
    v_action := 'created'; v_to := new.status; v_id := new.id;
  elsif tg_op = 'DELETE' then
    v_action := 'deleted'; v_from := old.status; v_id := old.id;
  else
    v_id := new.id;
    if new.status is distinct from old.status then
      v_action := 'status_changed'; v_from := old.status; v_to := new.status;
    elsif new.payload is distinct from old.payload then
      v_action := 'updated'; v_to := new.status;
    else
      return new;                                  -- nothing meaningful changed
    end if;
  end if;

  insert into public.audit_log (actor_id, actor_email, actor_role, entity, entity_id, action, from_status, to_status, summary)
  values (
    auth.uid(), v_email, v_role, v_entity, v_id, v_action, v_from, v_to,
    case v_action
      when 'created' then initcap(v_entity) || ' ' || v_id || ' created (' || coalesce(v_to, '-') || ')'
      when 'status_changed' then initcap(v_entity) || ' ' || v_id || ': ' || coalesce(v_from, '-') || ' → ' || coalesce(v_to, '-')
      when 'deleted' then initcap(v_entity) || ' ' || v_id || ' deleted'
      else initcap(v_entity) || ' ' || v_id || ' edited'
    end
  );
  return coalesce(new, old);
end;
$$;

create trigger purchase_requests_audit after insert or update or delete on public.purchase_requests
  for each row execute function public.write_audit();
create trigger quotations_audit after insert or update or delete on public.quotations
  for each row execute function public.write_audit();
create trigger purchase_orders_audit after insert or update or delete on public.purchase_orders
  for each row execute function public.write_audit();

-- ---------- row level security ----------
alter table public.profiles          enable row level security;
alter table public.purchase_requests enable row level security;
alter table public.quotations        enable row level security;
alter table public.purchase_orders   enable row level security;
alter table public.audit_log         enable row level security;

create policy "profiles readable by signed-in users" on public.profiles for select to authenticated using (true);
create policy "update own profile" on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()) and role = (select public.my_role()));

-- purchase requests: staff manage everything; suppliers only see published ones
create policy "read requests" on public.purchase_requests for select to authenticated
  using ((select public.is_staff()) or (visible_to_suppliers and (select public.my_role()) = 'supplier'));
create policy "staff insert requests" on public.purchase_requests for insert to authenticated with check ((select public.is_staff()));
create policy "staff update requests" on public.purchase_requests for update to authenticated using ((select public.is_staff()));
create policy "staff delete requests" on public.purchase_requests for delete to authenticated using ((select public.is_staff()));

-- quotations: staff see and decide all; suppliers see and edit only their own
create policy "read quotations" on public.quotations for select to authenticated
  using ((select public.is_staff()) or supplier_id = (select auth.uid()));
create policy "supplier submits quotations" on public.quotations for insert to authenticated
  with check ((select public.my_role()) = 'supplier');
create policy "update quotations" on public.quotations for update to authenticated
  using ((select public.is_staff()) or supplier_id = (select auth.uid()));
create policy "staff delete quotations" on public.quotations for delete to authenticated using ((select public.is_staff()));

-- purchase orders: staff issue and close; suppliers see and progress their own
create policy "read orders" on public.purchase_orders for select to authenticated
  using ((select public.is_staff()) or supplier_id = (select auth.uid()));
create policy "staff issue orders" on public.purchase_orders for insert to authenticated with check ((select public.is_staff()));
create policy "update orders" on public.purchase_orders for update to authenticated
  using ((select public.is_staff()) or supplier_id = (select auth.uid()));
create policy "staff delete orders" on public.purchase_orders for delete to authenticated using ((select public.is_staff()));

-- audit log: read-only, staff only (rows come from triggers)
create policy "staff read audit log" on public.audit_log for select to authenticated using ((select public.is_staff()));

-- ---------- live updates ----------
alter publication supabase_realtime add table public.purchase_requests, public.quotations, public.purchase_orders, public.audit_log;

-- ---------- storage for quotation PDFs ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('quotation-files', 'quotation-files', false, 10485760, array['application/pdf'])
on conflict (id) do nothing;

create policy "signed-in users read quotation files" on storage.objects
  for select to authenticated using (bucket_id = 'quotation-files');
create policy "suppliers upload into their own folder" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'quotation-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- internal helpers are not callable from the public API
revoke execute on function public.my_role() from anon;
revoke execute on function public.is_staff() from anon;
revoke execute on function public.handle_new_user() from anon, authenticated;
revoke execute on function public.write_audit() from anon, authenticated;
revoke execute on function public.order_rules() from anon, authenticated;
revoke execute on function public.quotation_rules() from anon, authenticated;
