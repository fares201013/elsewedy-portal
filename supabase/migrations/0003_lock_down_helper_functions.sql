-- Trigger functions are never callable through the API.
-- my_role()/is_staff() only tell a signed-in user their own role; they are
-- needed by the security policies, so signed-in users keep execute rights.
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.write_audit() from public, anon, authenticated;
revoke execute on function public.order_rules() from public, anon, authenticated;
revoke execute on function public.quotation_rules() from public, anon, authenticated;
revoke execute on function public.touch_updated_at() from public, anon, authenticated;
revoke execute on function public.my_role() from public, anon;
revoke execute on function public.is_staff() from public, anon;
grant execute on function public.my_role() to authenticated;
grant execute on function public.is_staff() to authenticated;
