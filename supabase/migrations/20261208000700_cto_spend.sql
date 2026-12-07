-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — spending CTO (TASK-048, EPIC-5)
--
-- CTO can now be requested: "earn before use" is checked at submit and again at approval, in the
-- request's and the decision's own transactions, with the person's row locked (lib/data/cto.ts
-- assertCtoCovers). So TASK-045's stop-gap — refusing every CTO request in the database — goes.
-- ═════════════════════════════════════════════════════════════════════════════

drop trigger leave_requests_no_credited on public.leave_requests;
drop function public.guard_no_credited_requests();
