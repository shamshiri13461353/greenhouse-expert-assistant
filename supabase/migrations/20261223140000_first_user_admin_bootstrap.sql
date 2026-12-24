-- Assign the first registered account admin atomically; later accounts are experts.
create or replace function public.register_app_user(
  p_username text,
  p_password_hash text,
  p_display_name text
) returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  assigned_role text;
begin
  perform pg_advisory_xact_lock(hashtext('greenhouse-expert-assistant-first-admin'));
  if exists (select 1 from public.app_users) then
    assigned_role := 'expert';
  else
    assigned_role := 'admin';
  end if;
  insert into public.app_users(username, password_hash, display_name, role)
  values (p_username, p_password_hash, p_display_name, assigned_role);
  return assigned_role;
end;
$$;
revoke all on function public.register_app_user(text,text,text) from public, anon, authenticated;
grant execute on function public.register_app_user(text,text,text) to service_role;
