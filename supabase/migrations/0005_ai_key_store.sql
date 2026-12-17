-- Server-only settings (e.g. the AI Gateway key). Nobody can read this table
-- through the API; only Edge Functions using the service role can.
create table public.app_secrets (
  name        text primary key,
  value       text not null,
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);
alter table public.app_secrets enable row level security;
revoke all on public.app_secrets from anon, authenticated;

-- Staff can set (never read back) the AI key from inside the portal.
create or replace function public.set_ai_key(p_key text)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_staff() then
    raise exception 'Only Elsewedy staff can configure the AI key';
  end if;
  if p_key is null or length(trim(p_key)) < 20 then
    raise exception 'That does not look like an API key';
  end if;
  insert into public.app_secrets (name, value, updated_at, updated_by)
  values ('AI_GATEWAY_API_KEY', trim(p_key), now(), auth.uid())
  on conflict (name) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
end;
$$;
revoke execute on function public.set_ai_key(text) from public, anon;
grant execute on function public.set_ai_key(text) to authenticated;
