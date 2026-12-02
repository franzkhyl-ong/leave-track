-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — paging My requests (TASK-024, backlog #22)
--
-- My requests is read a page at a time, newest first, per person:
--   where user_id = $1 and not is_deleted [and (created_at, id) < cursor]
--   order by created_at desc, id desc limit 21
-- This index matches that exactly, so every page — the first or the hundredth — is a short
-- index read instead of fetching and sorting all of the person's requests. Partial (like
-- leave_requests_active_user_status_idx): soft-deleted requests are never listed.
-- The plain (user_id) index stays: foreign-key checks need every row, deleted or not.
-- ═════════════════════════════════════════════════════════════════════════════

create index leave_requests_user_created_idx
  on public.leave_requests (user_id, created_at desc, id desc)
  where not is_deleted;
