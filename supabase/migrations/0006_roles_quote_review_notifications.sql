-- 0006: who may do what, admin review of supplier quotations, and notifications.
--
-- Flow:
--   employee creates a request  -> admin (manager) approves / rejects
--   approved request            -> published to suppliers automatically
--   supplier submits quotation  -> admin approves / rejects / puts on hold
--   admin-approved quotation    -> employee accepts it, which issues the purchase order
--   supplier ships the order    -> employee confirms receipt
-- Every step writes a notification for the people it concerns.

-- ---------- notifications ----------
create table if not exists public.notifications (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  title       text not null,
  body        text,
  page        text,             -- portal page to open
  record_id   text,             -- PR- / QT- / PO- id
  created_at  timestamptz not null default now(),
  read_at     timestamptz
);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);
alter table public.notifications enable row level security;

drop policy if exists "read own notifications" on public.notifications;
create policy "read own notifications" on public.notifications
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "mark own notifications read" on public.notifications;
create policy "mark own notifications read" on public.notifications
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "delete own notifications" on public.notifications;
create policy "delete own notifications" on public.notifications
  for delete to authenticated using (user_id = (select auth.uid()));
-- no insert policy: only the triggers below (security definer) create notifications

do $$ begin
  alter publication supabase_realtime add table public.notifications;
exception when duplicate_object then null; end $$;

-- send to one user
create or replace function public.notify_user(p_user uuid, p_title text, p_body text, p_page text, p_record text)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications (user_id, title, body, page, record_id)
  select p_user, p_title, p_body, p_page, p_record where p_user is not null;
$$;

-- send to everyone with a role (except the person who did the action)
create or replace function public.notify_role(p_role text, p_title text, p_body text, p_page text, p_record text)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications (user_id, title, body, page, record_id)
  select id, p_title, p_body, p_page, p_record from public.profiles
  where role = p_role and id is distinct from auth.uid();
$$;

revoke all on function public.notify_user(uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function public.notify_role(text, text, text, text, text) from public, anon, authenticated;

-- ---------- requests ----------
create or replace function public.request_rules()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r text := public.my_role();
begin
  if tg_op = 'INSERT' then
    if r <> 'employee' then
      raise exception 'Only employees can create purchase requests';
    end if;
    new.created_by := coalesce(new.created_by, auth.uid());
  end if;

  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.status in ('Approved', 'Rejected', 'Rejected for Change') and r <> 'manager' then
      raise exception 'Only the admin can approve or reject a request';
    end if;
  end if;

  -- approved requests go to suppliers automatically
  if new.status = 'Approved' and (tg_op = 'INSERT' or old.status is distinct from 'Approved') then
    new.visible_to_suppliers := true;
    new.payload := jsonb_set(coalesce(new.payload, '{}'::jsonb), '{visibleToSuppliers}', 'true'::jsonb);
  end if;
  return new;
end;
$$;

drop trigger if exists purchase_requests_rules on public.purchase_requests;
create trigger purchase_requests_rules before insert or update on public.purchase_requests
  for each row execute function public.request_rules();

create or replace function public.request_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  label text := new.id || ' · ' || coalesce(nullif(new.title, ''), 'Purchase request');
begin
  if new.status = 'Under Review' and (tg_op = 'INSERT' or old.status is distinct from 'Under Review') then
    perform public.notify_role('manager', 'New request needs your approval', label, 'approvals', new.id);
  end if;

  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.status = 'Approved' then
      perform public.notify_user(new.created_by, 'Your request was approved', label || ' is now open to suppliers.', 'request-view', new.id);
      perform public.notify_role('supplier', 'New opportunity', label || ' is open for quotations.', 'opportunities', new.id);
    elsif new.status in ('Rejected', 'Rejected for Change') then
      perform public.notify_user(new.created_by, 'Your request was ' || lower(new.status), label, 'request-view', new.id);
    end if;
  end if;
  return null;
end;
$$;

drop trigger if exists purchase_requests_notify on public.purchase_requests;
create trigger purchase_requests_notify after insert or update on public.purchase_requests
  for each row execute function public.request_notify();

-- ---------- quotations ----------
-- statuses: Submitted (waiting for admin) · On Hold · Approved by Admin · Revision Requested · Rejected · Accepted
create or replace function public.quotation_rules()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r text := public.my_role();
begin
  if tg_op = 'INSERT' and r = 'supplier' then
    new.supplier_id := auth.uid();
    new.status := 'Submitted';
  end if;

  if tg_op = 'UPDATE' then
    if r = 'supplier' then
      new.supplier_id := old.supplier_id;
      if new.status is distinct from old.status and new.status <> 'Submitted' then
        raise exception 'Suppliers can only submit or resubmit a quotation';
      end if;
    elsif new.status is distinct from old.status then
      if new.status in ('Approved by Admin', 'On Hold', 'Rejected', 'Revision Requested') and r <> 'manager' then
        raise exception 'Only the admin can review supplier quotations';
      end if;
      if new.status = 'Accepted' then
        if r <> 'employee' then
          raise exception 'Only the employee can accept a quotation and issue the purchase order';
        end if;
        if old.status <> 'Approved by Admin' then
          raise exception 'The admin has to approve this quotation first';
        end if;
      end if;
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.quotation_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  owner uuid;
  label text := new.id || ' · ' || coalesce(new.supplier_name, 'Supplier') || ' for ' || coalesce(new.request_id, 'a request');
begin
  select created_by into owner from public.purchase_requests where id = new.request_id;

  if new.status = 'Submitted' and (tg_op = 'INSERT' or old.status is distinct from 'Submitted') then
    perform public.notify_role('manager', 'New quotation to review', label, 'supplier-offers', new.id);
    perform public.notify_user(owner, 'New quotation · waiting for admin approval', label, 'supplier-offers', new.id);
  end if;

  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.status = 'Approved by Admin' then
      perform public.notify_user(owner, 'Quotation approved by admin', label || ' is ready for your decision.', 'supplier-offers', new.id);
      perform public.notify_user(new.supplier_id, 'Your quotation passed admin review', label, 'quotations', new.id);
    elsif new.status = 'On Hold' then
      perform public.notify_user(owner, 'Quotation put on hold', label, 'supplier-offers', new.id);
      perform public.notify_user(new.supplier_id, 'Your quotation is on hold', label || ' is waiting for further review.', 'quotations', new.id);
    elsif new.status = 'Rejected' then
      perform public.notify_user(owner, 'Quotation rejected', label, 'supplier-offers', new.id);
      perform public.notify_user(new.supplier_id, 'Your quotation was rejected', label, 'quotations', new.id);
    elsif new.status = 'Revision Requested' then
      perform public.notify_user(new.supplier_id, 'Revision requested', label || ': please update your offer.', 'quotations', new.id);
    elsif new.status = 'Accepted' then
      perform public.notify_user(new.supplier_id, 'Your quotation was accepted', label || ': a purchase order is on its way.', 'orders', new.id);
      perform public.notify_role('manager', 'Quotation accepted', label, 'purchase-orders', new.id);
    end if;
  end if;
  return null;
end;
$$;

drop trigger if exists quotations_notify on public.quotations;
create trigger quotations_notify after insert or update on public.quotations
  for each row execute function public.quotation_notify();

-- ---------- purchase orders ----------
create or replace function public.order_rules()
returns trigger language plpgsql security definer set search_path = public as $$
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
  elsif tg_op = 'INSERT' and public.my_role() <> 'employee' then
    raise exception 'Only the employee issues purchase orders';
  end if;
  return new;
end;
$$;

create or replace function public.order_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  owner uuid;
  label text := new.id || coalesce(' · ' || new.request_id, '');
begin
  select created_by into owner from public.purchase_requests where id = new.request_id;
  if tg_op = 'INSERT' then
    perform public.notify_user(new.supplier_id, 'New purchase order', label || ': please confirm it.', 'orders', new.id);
  elsif new.status is distinct from old.status then
    if new.status ilike '%received%' or new.status ilike '%completed%' then
      perform public.notify_user(new.supplier_id, 'Delivery confirmed', label || ' was received. Order completed.', 'orders', new.id);
      perform public.notify_role('manager', 'Order completed', label, 'completed-orders', new.id);
    else
      perform public.notify_user(owner, 'Order update: ' || new.status, label, 'purchase-orders', new.id);
      perform public.notify_role('manager', 'Order update: ' || new.status, label, 'purchase-orders', new.id);
    end if;
  end if;
  return null;
end;
$$;

drop trigger if exists purchase_orders_notify on public.purchase_orders;
create trigger purchase_orders_notify after insert or update on public.purchase_orders
  for each row execute function public.order_notify();

revoke all on function public.request_rules() from public, anon, authenticated;
revoke all on function public.request_notify() from public, anon, authenticated;
revoke all on function public.quotation_notify() from public, anon, authenticated;
revoke all on function public.order_notify() from public, anon, authenticated;
