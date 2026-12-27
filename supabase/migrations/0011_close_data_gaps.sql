-- Closes six gaps found by attacking a copy of the database (Dec 2026).
-- Additions only: no existing trigger, policy or function is changed.
-- The older *_rules triggers decide who may change a STATUS; these guards protect the rest of the record.
-- The name "zguard" matters: Postgres runs triggers in alphabetical order, so they check the final values.
-- The server itself (Volt's Edge Function, no signed-in user) is not limited.

-- a number inside a payload, or null when it is missing or not a number
create function public.payload_num(p jsonb, k text) returns numeric
language sql immutable set search_path = public as $$
  select case when p ->> k ~ '^\s*-?\d+(\.\d+)?([eE][+-]?\d+)?\s*$' then (p ->> k)::numeric end
$$;

-- ---------- 1 + 5. purchase requests ----------
create function public.request_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  r text := public.my_role();
  -- what may still change once a request is no longer being written
  free text[] := array['status', 'visibleToSuppliers', 'updatedAt', 'history'];
begin
  if uid is null then return coalesce(new, old); end if;

  if tg_op = 'DELETE' then
    if r is distinct from 'manager' and old.created_by is distinct from uid then
      raise exception 'Only the employee who created this request, or the admin, can delete it';
    end if;
    if exists (select 1 from public.quotations where request_id = old.id)
       or exists (select 1 from public.purchase_orders where request_id = old.id) then
      raise exception 'This request already has supplier quotations, so it cannot be deleted';
    end if;
    if r is distinct from 'manager' and old.status = 'Approved' then
      raise exception 'An approved request cannot be deleted';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    if new.status is null or new.status not in ('Draft', 'Under Review') then
      raise exception 'A new request starts as a draft or goes to the admin for review';
    end if;
    new.created_by := uid;
  else
    new.id := old.id;
    new.created_by := old.created_by;
    if r is distinct from 'manager' then
      if old.created_by is distinct from uid then
        raise exception 'Only the employee who created this request, or the admin, can change it';
      end if;
      if old.status in ('Draft', 'Rejected for Change') then
        if new.status is distinct from old.status and (new.status is null or new.status not in ('Draft', 'Under Review')) then
          raise exception 'Only the admin can approve or reject a request';
        end if;
      else
        if new.status is distinct from old.status then
          raise exception 'This request is already with the admin, its status cannot be changed';
        end if;
        if (coalesce(new.payload, '{}') - free) is distinct from (coalesce(old.payload, '{}') - free) then
          raise exception 'The details of a request cannot be changed after it was sent for approval';
        end if;
        new.title := old.title; new.category := old.category; new.priority := old.priority;
        new.department := old.department; new.cost := old.cost; new.required_date := old.required_date;
      end if;
    end if;
  end if;

  -- suppliers only ever see an approved request, and the payload always tells the same story as the columns
  if new.status is distinct from 'Approved' then new.visible_to_suppliers := false; end if;
  new.payload := coalesce(new.payload, '{}');
  if new.payload ->> 'status' is distinct from new.status then
    new.payload := jsonb_set(new.payload, '{status}', to_jsonb(new.status));
  end if;
  if coalesce(new.payload ->> 'visibleToSuppliers', 'false') is distinct from new.visible_to_suppliers::text then
    new.payload := jsonb_set(new.payload, '{visibleToSuppliers}', to_jsonb(new.visible_to_suppliers));
  end if;
  new.cost := coalesce(public.payload_num(new.payload, 'cost'), new.cost);
  return new;
end $$;

create trigger purchase_requests_zguard before insert or update or delete on public.purchase_requests
  for each row execute function public.request_guard();

-- ---------- 2 (and the form side of 4). quotations ----------
create function public.quotation_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  r text := public.my_role();
  staff_free text[] := array['status', 'feedback', 'history', 'aiAnalysis', 'updatedAt'];
  -- written by Volt or Elsewedy, never by the supplier
  server_keys text[] := array['aiAnalysis', 'aiCheck', 'approvedBy', 'approvedAt', 'rejectedBy', 'negotiation'];
begin
  if uid is null then return coalesce(new, old); end if;

  if tg_op = 'DELETE' then
    if r is distinct from 'manager' then raise exception 'Only the admin can delete a quotation'; end if;
    if exists (select 1 from public.purchase_orders where quotation_id = old.id) then
      raise exception 'This quotation already has a purchase order, so it cannot be deleted';
    end if;
    return old;
  end if;
  new.payload := coalesce(new.payload, '{}');

  if r = 'supplier' then
    if tg_op = 'INSERT' then
      if not exists (select 1 from public.purchase_requests q
                     where q.id = new.request_id and q.status = 'Approved' and q.visible_to_suppliers) then
        raise exception 'This request is not open for quotations';
      end if;
      new.payload := new.payload - server_keys;
    else
      if old.status is distinct from 'Revision Requested' then
        raise exception 'A submitted quotation cannot be changed unless Elsewedy asks for a revision';
      end if;
      if exists (select 1 from public.quote_negotiations n where n.quotation_id = old.id
                 and n.status in ('awaiting_supplier', 'supplier_countered', 'accepted')) then
        raise exception 'This quotation is being negotiated: upload the revised PDF from the negotiation';
      end if;
      new.id := old.id;
      new.request_id := old.request_id;
      new.supplier_name := old.supplier_name;
      -- Volt's old score was for the old offer; everything else the server wrote stays as it was
      new.payload := (new.payload - server_keys)
        || coalesce((select jsonb_object_agg(key, value) from jsonb_each(coalesce(old.payload, '{}'))
                     where key = any (array['approvedBy', 'approvedAt', 'rejectedBy', 'negotiation', 'supplierName', 'supplierEmail', 'submittedAt'])), '{}');
    end if;

    -- one price, one file, one request: the columns and the payload may not disagree
    if coalesce(public.payload_num(new.payload, 'total'), 0) <= 0 then
      raise exception 'Enter the total price of the quotation';
    end if;
    new.total := round(public.payload_num(new.payload, 'total'), 2);
    new.currency := coalesce(nullif(btrim(new.payload ->> 'currency'), ''), 'EGP');
    new.file_path := new.payload ->> 'filePath';
    if split_part(coalesce(new.file_path, ''), '/', 1) is distinct from uid::text then
      raise exception 'Upload the quotation PDF from your own account';
    end if;
    if new.payload ->> 'requestId' is distinct from new.request_id then
      new.payload := jsonb_set(new.payload, '{requestId}', to_jsonb(new.request_id));
    end if;

  elsif tg_op = 'UPDATE' then
    -- staff decide on an offer, they do not rewrite it
    if (new.payload - staff_free) is distinct from (coalesce(old.payload, '{}') - staff_free) then
      raise exception 'The terms of a supplier''s quotation cannot be changed by Elsewedy staff';
    end if;
    new.id := old.id; new.request_id := old.request_id; new.supplier_id := old.supplier_id;
    new.supplier_name := old.supplier_name; new.total := old.total; new.currency := old.currency;
    new.file_path := old.file_path;
  end if;

  if new.payload ->> 'status' is distinct from new.status then
    new.payload := jsonb_set(new.payload, '{status}', to_jsonb(new.status));
  end if;
  return new;
end $$;

create trigger quotations_zguard before insert or update or delete on public.quotations
  for each row execute function public.quotation_guard();

-- ---------- 6. purchase orders ----------
create function public.order_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  r text := public.my_role();
  q public.quotations;
  k text;
  -- the contract: fixed from the moment the order is issued
  fixed text[] := array['id', 'quotationId', 'requestId', 'product', 'quantity', 'unitPrice', 'total', 'currency', 'supplierName', 'supplierEmail'];
begin
  if uid is null then return coalesce(new, old); end if;

  if tg_op = 'DELETE' then
    if r is distinct from 'manager' then raise exception 'Only the admin can delete a purchase order'; end if;
    return old;
  end if;
  new.payload := coalesce(new.payload, '{}');

  if tg_op = 'INSERT' then
    select * into q from public.quotations where id = new.quotation_id;
    if q.id is null or q.status is distinct from 'Accepted' then
      raise exception 'A purchase order needs an accepted quotation';
    end if;
    if exists (select 1 from public.purchase_orders where quotation_id = q.id) then
      raise exception 'This quotation already has a purchase order';
    end if;
    if new.status is distinct from 'Awaiting Supplier Confirmation' then
      raise exception 'A new purchase order waits for the supplier to confirm it';
    end if;
    if round(public.payload_num(new.payload, 'total'), 2) is distinct from q.total or round(new.total, 2) is distinct from q.total then
      raise exception 'The purchase order total must be the accepted price (% %)', q.total, q.currency;
    end if;
    new.request_id := q.request_id;
    new.supplier_id := coalesce(q.supplier_id, new.supplier_id);
    new.currency := q.currency;
  else
    if r = 'supplier' then fixed := fixed || 'receiptConfirmedAt'::text; end if;
    foreach k in array fixed loop
      if new.payload -> k is distinct from old.payload -> k then
        raise exception 'The terms of an issued purchase order cannot be changed (%)', k;
      end if;
    end loop;
    new.id := old.id; new.quotation_id := old.quotation_id; new.request_id := old.request_id;
    new.supplier_id := old.supplier_id; new.supplier_email := old.supplier_email;
    new.total := old.total; new.currency := old.currency;
  end if;

  if new.payload ->> 'status' is distinct from new.status then
    new.payload := jsonb_set(new.payload, '{status}', to_jsonb(new.status));
  end if;
  return new;
end $$;

create trigger purchase_orders_zguard before insert or update or delete on public.purchase_orders
  for each row execute function public.order_guard();

-- these run from triggers only, nobody calls them directly
revoke all on function public.payload_num(jsonb, text) from public, anon, authenticated;
revoke all on function public.request_guard() from public, anon, authenticated;
revoke all on function public.quotation_guard() from public, anon, authenticated;
revoke all on function public.order_guard() from public, anon, authenticated;

-- ---------- 3. quotation files ----------
-- "restrictive" = one more condition on top of the existing policy
create policy "quotation files: staff or the owner of the folder" on storage.objects
  as restrictive for select to authenticated
  using (
    bucket_id <> 'quotation-files'
    or (select public.is_staff())
    or (storage.foldername(name))[1] = (select auth.uid())::text
  );
