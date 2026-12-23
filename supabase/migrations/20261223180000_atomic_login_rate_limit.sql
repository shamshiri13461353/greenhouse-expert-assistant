-- Atomically increment failed login attempts to prevent concurrent requests bypassing lockout.
create or replace function public.record_login_failure(
  p_identity_hash text,
  p_limit integer default 10
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  attempt_row public.login_attempts%rowtype;
begin
  if p_identity_hash is null or p_identity_hash = '' or p_limit < 1 or p_limit > 100 then
    raise exception 'invalid login throttle arguments' using errcode = '22023';
  end if;

  insert into public.login_attempts(identity_hash, attempts, window_start, locked_until)
  values (p_identity_hash, 0, now(), to_timestamp(0))
  on conflict (identity_hash) do nothing;

  select * into attempt_row
    from public.login_attempts
   where identity_hash = p_identity_hash
   for update;

  if attempt_row.window_start <= now() - interval '15 minutes' then
    update public.login_attempts
       set attempts = 1,
           window_start = now(),
           locked_until = case when p_limit <= 1 then now() + interval '15 minutes' else to_timestamp(0) end
     where identity_hash = p_identity_hash;
  else
    update public.login_attempts
       set attempts = attempts + 1,
           locked_until = case
             when attempts + 1 >= p_limit then now() + interval '15 minutes'
             else locked_until
           end
     where identity_hash = p_identity_hash;
  end if;
end;
$$;

revoke all on function public.record_login_failure(text, integer) from public, anon, authenticated;
grant execute on function public.record_login_failure(text, integer) to service_role;
