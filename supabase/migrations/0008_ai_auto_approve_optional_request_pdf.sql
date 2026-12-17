-- 0008: Volt AI approves matching quotations by itself, and the employee's
-- request PDF becomes optional (the supplier's quotation PDF stays required).
--
-- Quotation life: AI Screening -> (Volt) Approved by AI | Submitted | Rejected
--                   match            -> Approved by AI  (straight to the employee)
--                   partial/unreadable -> Submitted      (the admin decides)
--                   mismatch         -> Rejected        (never shown to Elsewedy)
--                 Submitted -> (admin) Approved by Admin | On Hold | Revision Requested | Rejected
--                 Approved by AI | Approved by Admin -> (employee) Accepted -> purchase order

-- ---------- requests: every field required, the PDF is optional ----------
create or replace function public.request_rules()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r text := public.my_role();
  p jsonb := coalesce(new.payload, '{}'::jsonb);
  f text;
  missing text[] := '{}';
begin
  if tg_op = 'INSERT' then
    if r <> 'employee' then
      raise exception 'Only employees can create purchase requests';
    end if;
    new.created_by := coalesce(new.created_by, auth.uid());
  end if;

  if new.status = 'Under Review' and (tg_op = 'INSERT' or old.status is distinct from 'Under Review') then
    foreach f in array array['title','category','item','description','quantity','unit','priority','unitPrice',
                             'requiredDate','location','notes','justification','technicalSpecs'] loop
      if public.blank(p ->> f) then missing := missing || f; end if;
    end loop;
    if array_length(missing, 1) > 0 then
      raise exception 'Fill in every field before submitting (missing: %)', array_to_string(missing, ', ');
    end if;
  end if;

  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.status in ('Approved', 'Rejected', 'Rejected for Change') and r <> 'manager' then
      raise exception 'Only the admin can approve or reject a request';
    end if;
  end if;

  if new.status = 'Approved' and (tg_op = 'INSERT' or old.status is distinct from 'Approved') then
    new.visible_to_suppliers := true;
    new.payload := jsonb_set(coalesce(new.payload, '{}'::jsonb), '{visibleToSuppliers}', 'true'::jsonb);
  end if;
  return new;
end;
$$;

-- ---------- quotations: the employee may accept an AI-approved offer ----------
create or replace function public.quotation_rules()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r text := public.my_role();
  p jsonb := coalesce(new.payload, '{}'::jsonb);
  f text;
  missing text[] := '{}';
begin
  if tg_op = 'INSERT' and r = 'supplier' then
    new.supplier_id := auth.uid();
    new.status := 'AI Screening';
    new.payload := jsonb_set(p, '{status}', '"AI Screening"'::jsonb);
    foreach f in array array['product','brand','model','quantity','unit','unitPrice','total','currency','delivery',
                             'warranty','payment','validity','conditions','specs','notes','filePath'] loop
      if public.blank(p ->> f) then missing := missing || f; end if;
    end loop;
    if public.blank(new.file_path) and not ('filePath' = any(missing)) then missing := missing || 'filePath'::text; end if;
    if array_length(missing, 1) > 0 then
      raise exception 'Fill in every field and attach the quotation PDF before submitting (missing: %)', array_to_string(missing, ', ');
    end if;
  end if;

  if tg_op = 'UPDATE' then
    if r = 'supplier' then
      new.supplier_id := old.supplier_id;
      if new.status is distinct from old.status then
        raise exception 'Suppliers cannot change the status of a submitted quotation';
      end if;
    elsif new.status is distinct from old.status and r is not null then
      -- r is null only for the server (Volt AI screening with the service role)
      if old.status = 'AI Screening' then
        raise exception 'Volt AI is still checking this quotation';
      end if;
      if new.status = 'Approved by AI' then
        raise exception 'Only Volt AI can mark a quotation as approved by AI';
      end if;
      if new.status in ('Approved by Admin', 'On Hold', 'Rejected', 'Revision Requested') and r <> 'manager' then
        raise exception 'Only the admin can review supplier quotations';
      end if;
      if new.status = 'Accepted' then
        if r <> 'employee' then
          raise exception 'Only the employee can accept a quotation and issue the purchase order';
        end if;
        if old.status not in ('Approved by Admin', 'Approved by AI') then
          raise exception 'This quotation has to be approved first';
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

  -- Volt's screening result
  if tg_op = 'UPDATE' and old.status = 'AI Screening' and new.status = 'Rejected' then
    perform public.notify_user(new.supplier_id, 'Rejected by Volt AI', label || ': the offer does not match the request requirements.', 'quotations', new.id);
    return null;
  end if;
  if tg_op = 'UPDATE' and old.status = 'AI Screening' and new.status = 'Approved by AI' then
    perform public.notify_user(owner, 'Quotation approved by Volt AI', label || ' matches your request and is ready for your decision.', 'supplier-offers', new.id);
    perform public.notify_user(new.supplier_id, 'Your quotation was approved by Volt AI', label || ' is now with the Elsewedy employee.', 'quotations', new.id);
    perform public.notify_role('manager', 'Volt AI approved a quotation', label, 'supplier-offers', new.id);
    return null;
  end if;

  if new.status = 'Submitted' and (tg_op = 'INSERT' or old.status is distinct from 'Submitted') then
    perform public.notify_role('manager', 'New quotation to review', label || ' · Volt AI needs your decision', 'supplier-offers', new.id);
    perform public.notify_user(owner, 'New quotation · waiting for admin approval', label, 'supplier-offers', new.id);
    if tg_op = 'UPDATE' and old.status = 'AI Screening' then
      perform public.notify_user(new.supplier_id, 'Your quotation is with the Elsewedy admin', label || ' needs a manual review.', 'quotations', new.id);
    end if;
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
