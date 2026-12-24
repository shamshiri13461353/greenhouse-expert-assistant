-- Reserve AI usage atomically so concurrent requests cannot bypass per-user quotas.
create or replace function public.consume_ai_usage(
  p_user_id bigint,
  p_image_count integer,
  p_call_limit integer default 20,
  p_image_limit integer default 60
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  usage_row public.ai_usage_limits%rowtype;
begin
  if p_image_count < 1 or p_call_limit < 1 or p_image_limit < 1 then
    raise exception 'invalid AI usage quota arguments' using errcode = '22023';
  end if;

  insert into public.ai_usage_limits(user_id, window_start, calls, images)
  values (p_user_id, now(), 0, 0)
  on conflict (user_id) do nothing;

  select * into usage_row
    from public.ai_usage_limits
   where user_id = p_user_id
   for update;

  if usage_row.window_start <= now() - interval '1 hour' then
    update public.ai_usage_limits
       set window_start = now(), calls = 0, images = 0
     where user_id = p_user_id
     returning * into usage_row;
  end if;

  if usage_row.calls >= p_call_limit
     or usage_row.images + p_image_count > p_image_limit then
    return false;
  end if;

  update public.ai_usage_limits
     set calls = calls + 1, images = images + p_image_count
   where user_id = p_user_id;

  return true;
end;
$$;

revoke all on function public.consume_ai_usage(bigint, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_ai_usage(bigint, integer, integer, integer) to service_role;
