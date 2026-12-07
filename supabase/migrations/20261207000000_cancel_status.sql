-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — a cancelled status (TASK-036, step 1 of 2)
--
-- An employee may cancel their own request while it is pending. A cancellation is a status
-- with its own audit row — never a delete or a soft delete (BR-04: the record stays, and a
-- soft-deleted request would vanish from the audit report).
--
-- Only the enum values here: Postgres can't use a value added by ALTER TYPE … ADD VALUE in the
-- same transaction, and each migration file runs as one transaction. The columns, check and
-- trigger that use 'cancelled' are the next migration.
-- ═════════════════════════════════════════════════════════════════════════════

alter type public.leave_status add value if not exists 'cancelled';
alter type public.audit_action add value if not exists 'cancelled';
