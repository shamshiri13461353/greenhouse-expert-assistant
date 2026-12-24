-- Atomically throttle public registration attempts by a hashed source identity.
create or replace function public.consume_registration_attempt(
  p_identity_hash text,
  p_limit integer default 5
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  attempt_row public.login_attempts%rowtype;
begin
  if p_identity_hash is null or p_identity_hash = '' or p_limit < 1 then
    raise exception 'invalid registration throttle arguments' using errcode = '22023';
  end if;

  insert into public.login_attempts(identity_hash, attempts, window_start, locked_until)
  values (p_identity_hash, 0, now(), to_timestamp(0))
  on conflict (identity_hash) do nothing;

  select * into attempt_row
    from public.login_attempts
   where identity_hash = p_identity_hash
   for update;

  if attempt_row.window_start <= now() - interval '1 hour' then
    update public.login_attempts
       set attempts = 0, window_start = now(), locked_until = to_timestamp(0)
     where identity_hash = p_identity_hash
     returning * into attempt_row;
  end if;

  if attempt_row.locked_until > now() or attempt_row.attempts >= p_limit then
    update public.login_attempts
       set locked_until = now() + interval '1 hour'
     where identity_hash = p_identity_hash;
    return false;
  end if;

  update public.login_attempts
     set attempts = attempts + 1,
         locked_until = case when attempts + 1 >= p_limit then now() + interval '1 hour' else to_timestamp(0) end
   where identity_hash = p_identity_hash;

  return true;
end;
$$;

revoke all on function public.consume_registration_attempt(text, integer) from public, anon, authenticated;
grant execute on function public.consume_registration_attempt(text, integer) to service_role;
