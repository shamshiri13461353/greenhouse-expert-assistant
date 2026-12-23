-- Public registration must never grant admin. Provision the admin from server-only environment variables.
create or replace function public.register_app_user(
  p_username text,
  p_password_hash text,
  p_display_name text
) returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.app_users(username, password_hash, display_name, role)
  values (p_username, p_password_hash, p_display_name, 'expert');
  return 'expert';
end;
$$;

revoke all on function public.register_app_user(text, text, text) from public, anon, authenticated;
grant execute on function public.register_app_user(text, text, text) to service_role;
