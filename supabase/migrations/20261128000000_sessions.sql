-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — sign-in sessions and attempts (TASK-019, ADR-LeaveTrack-E003)
--
-- sessions: one row per signed-in browser. The cookie holds a random token; only its
--   SHA-256 is stored, so reading this table can't hijack a session. Every request looks
--   the token up joined to users (lib/data/sessions.ts), so the role always comes from
--   users. Sign-out sets revoked_at.
-- sign_in_attempts: code requests ('send') and code entries ('verify') per email, for the
--   attempt limits (3 sends / 5 wrong codes per email per 15 minutes).
-- Neither table is a decision record (BR-04 doesn't apply): old rows may be pruned.
-- ═════════════════════════════════════════════════════════════════════════════

create table public.sessions (
  id          uuid primary key default gen_random_uuid(),
  token_hash  bytea not null unique check (octet_length(token_hash) = 32),
  user_id     uuid not null references public.users (id) on delete restrict,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  revoked_at  timestamptz,
  constraint sessions_expiry_after_creation check (expires_at > created_at)
);

create index sessions_user_id_idx on public.sessions (user_id);

create table public.sign_in_attempts (
  id            uuid primary key default gen_random_uuid(),
  email         text not null check (email = lower(email)),
  kind          text not null check (kind in ('send', 'verify')),
  succeeded     boolean not null,
  attempted_at  timestamptz not null default now()
);

create index sign_in_attempts_email_idx on public.sign_in_attempts (email, kind, attempted_at);

-- [A5] RLS with no policies, like every other table: nothing over Supabase's REST API.
alter table public.sessions enable row level security;
alter table public.sign_in_attempts enable row level security;

comment on table public.sessions is
  'Sign-in sessions (ADR-LeaveTrack-E003). token_hash = sha256(cookie token); the role is read from users on every request.';
comment on table public.sign_in_attempts is
  'Code requests and entries per email, for sign-in attempt limits (ADR-LeaveTrack-E003).';
