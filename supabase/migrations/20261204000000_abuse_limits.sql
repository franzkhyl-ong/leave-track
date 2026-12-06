-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — abuse limits (TASK-027, backlog #45 and the rate-limit half of #17)
--
-- 1. sign_in_attempts.client_key: which client made the attempt — an HMAC of its network address
--    (lib/client-key.ts), never the address itself. Sign-in limits now count per address *and*
--    client, per client, and per address across all clients (ADR-LeaveTrack-E003 amendment), so
--    a stranger can't use up a colleague's attempts. Rows from before this get 'unknown'; they
--    leave the 15-minute window on their own.
-- 2. api_rate_limits: per-user counters for the API writes (submit, decide), one row per user,
--    action and fixed window, incremented with one atomic upsert. Not a decision record: rows are
--    pruned (TASK-031), hence DELETE for the app role.
-- ═════════════════════════════════════════════════════════════════════════════

alter table public.sign_in_attempts
  add column client_key text not null default 'unknown' check (length(client_key) between 1 and 128);

create index sign_in_attempts_client_idx
  on public.sign_in_attempts (client_key, kind, attempted_at);

create table public.api_rate_limits (
  user_id       uuid not null references public.users (id) on delete restrict,
  action        text not null check (action in ('submit', 'decide')),
  window_start  timestamptz not null,
  count         integer not null check (count > 0),
  primary key (user_id, action, window_start)
);

alter table public.api_rate_limits enable row level security;

-- The app role (ADR-LeaveTrack-E004): count requests, and prune old windows (TASK-031).
grant select, insert, update, delete on public.api_rate_limits to leavetrack_app;

comment on table public.api_rate_limits is
  'Per-user request counters for API writes (TASK-027). Pruned; not a decision record.';
