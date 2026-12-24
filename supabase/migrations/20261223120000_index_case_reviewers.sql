-- Index reviewer lookups and FK maintenance on reviewed cases.
create index if not exists case_submissions_reviewer_idx
  on public.case_submissions(reviewer_id);
