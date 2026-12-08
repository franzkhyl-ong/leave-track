import { ROLES, type Role } from '@/lib/types/domain';

/**
 * Route access rules. Pure and dependency-free: imported by proxy.ts AND by
 * server components (defence in depth — pages re-check with requireRole()).
 */

/**
 * The session cookie: an opaque random token, looked up in `sessions` on every request
 * (ADR-LeaveTrack-E003). It carries no role — the role is read from `users`.
 */
export const SESSION_COOKIE = 'lt_session';
export const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60;

export const LOGIN_PATH = '/login';
export const HOME_PATH = '/dashboard';
export const FORBIDDEN_PATH = '/forbidden';
/** Shown by the proxy (a rewrite) while the database can't be reached (TASK-030). */
export const UNAVAILABLE_PATH = '/unavailable';

/**
 * No session needed. The scheduled jobs — accrual (TASK-017) and prune (TASK-031) — are called by
 * Vercel Cron, which has no cookie: their handlers authenticate the caller with CRON_SECRET
 * instead (`lib/api/cron.ts`). Every other /api/jobs path still needs a session.
 * Browser error reports (TASK-032) come from any page, the sign-in page included; the route
 * takes same-origin JSON only, capped, with strict fields.
 */
const PUBLIC_PATHS = [
  LOGIN_PATH,
  '/api/health',
  '/api/jobs/accrual',
  '/api/jobs/prune',
  '/api/client-errors',
  // Signing out must work with an ended session too: it only ever ends your own (the cookie's).
  '/api/auth/sign-out',
] as const;

/** Most specific prefix first. Unlisted authenticated paths are open to every role. */
export const ROUTE_ROLES: ReadonlyArray<{ prefix: string; roles: readonly Role[] }> = [
  // HR reviews requests from people with no manager (TASK-013).
  { prefix: '/approvals', roles: ['manager', 'hr_admin'] },
  // No rule for /calendar: everyone has their own calendar, and the second view (a manager's team,
  // or the people HR reviews) is scoped to the session in SQL — an employee asking for it gets
  // their own (TASK-039, TASK-040).
  { prefix: '/audit', roles: ['hr_admin'] },
  { prefix: '/policies', roles: ['hr_admin'] },
  { prefix: '/api/audit', roles: ['hr_admin'] },
  // The staff list and its import (TASK-020).
  { prefix: '/staff', roles: ['hr_admin'] },
  { prefix: '/api/staff', roles: ['hr_admin'] },
  // HR's test error for the error tracker (TASK-023).
  { prefix: '/api/ops', roles: ['hr_admin'] },
  // Crediting CTO (TASK-046): approvers only; who exactly is checked in the SQL.
  { prefix: '/api/cto-credits', roles: ['manager', 'hr_admin'] },
];

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((path) => matchesPrefix(pathname, path));
}

export function requiredRolesFor(pathname: string): readonly Role[] | null {
  return ROUTE_ROLES.find((rule) => matchesPrefix(pathname, rule.prefix))?.roles ?? null;
}

export function canAccess(pathname: string, role: Role): boolean {
  const roles = requiredRolesFor(pathname);
  return roles === null || roles.includes(role);
}

const REDIRECT_BASE = 'http://leavetrack.invalid';
/** Whitespace, control characters and backslashes — URL parsers strip or reinterpret these. */
const UNSAFE_REDIRECT_CHARS = /[\s\u0000-\u001f\u007f\\]/;

/**
 * Only allow same-origin relative paths as post-login redirect targets (no open
 * redirect). Resolves the value the way a browser would and checks the origin is
 * unchanged, rather than pattern-matching prefixes like `//`.
 */
export function safeRedirectPath(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/') || UNSAFE_REDIRECT_CHARS.test(value)) {
    return HOME_PATH;
  }
  let url: URL;
  try {
    url = new URL(value, REDIRECT_BASE);
  } catch {
    return HOME_PATH;
  }
  if (url.origin !== REDIRECT_BASE || isPublicPath(url.pathname)) return HOME_PATH;
  return `${url.pathname}${url.search}${url.hash}`;
}
