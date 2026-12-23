-- Atomic admin review: the approved dataset row and case status change commit together.
create or replace function public.review_case_atomic(
  p_case_id bigint,
  p_reviewer_id bigint,
  p_action text,
  p_diagnosis text default null,
  p_note text default ''
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.case_submissions%rowtype;
  final_diagnosis text;
begin
  if p_action not in ('approve', 'reject') then
    raise exception 'invalid action' using errcode = '22023';
  end if;
  select * into c from public.case_submissions where id = p_case_id for update;
  if not found then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  if c.status <> 'pending' then
    raise exception 'case already reviewed' using errcode = 'P0001';
  end if;
  if p_action = 'approve' then
    final_diagnosis := coalesce(nullif(trim(p_diagnosis), ''), c.diagnosis);
    if final_diagnosis is null or final_diagnosis = '' then
      raise exception 'diagnosis required' using errcode = '22023';
    end if;
    insert into public.dataset(user_id, client_uid, crop, stage, diagnosis, note, image, raw_ai)
    values(c.user_id, 'approved-' || c.id::text, c.crop, c.stage, final_diagnosis, c.note, c.image, coalesce(c.raw_ai, '{}'::jsonb));
    update public.case_submissions
       set status = 'approved', diagnosis = final_diagnosis, reviewer_id = p_reviewer_id,
           reviewed_at = now(), review_note = coalesce(p_note, '')
     where id = p_case_id;
  else
    update public.case_submissions
       set status = 'rejected', reviewer_id = p_reviewer_id,
           reviewed_at = now(), review_note = coalesce(p_note, '')
     where id = p_case_id;
  end if;
  return jsonb_build_object('ok', true, 'status', p_action);
end;
$$;
revoke all on function public.review_case_atomic(bigint,bigint,text,text,text) from public, anon, authenticated;
grant execute on function public.review_case_atomic(bigint,bigint,text,text,text) to service_role;
