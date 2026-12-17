-- Self sign-up can't grant staff rights: employee/manager roles are only kept
-- for @elsewedy.com addresses (and Supabase requires e-mail confirmation before
-- sign-in). Anyone else who registers becomes a supplier.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  wanted text := coalesce(new.raw_user_meta_data ->> 'role', 'supplier');
begin
  if wanted in ('employee', 'manager') and lower(new.email) not like '%@elsewedy.com' then
    wanted := 'supplier';
  end if;
  if wanted not in ('employee', 'manager', 'supplier') then
    wanted := 'supplier';
  end if;
  insert into public.profiles (id, email, full_name, role, company, department, phone)
  values (
    new.id, new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)),
    wanted,
    new.raw_user_meta_data ->> 'company',
    new.raw_user_meta_data ->> 'department',
    new.raw_user_meta_data ->> 'phone'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
