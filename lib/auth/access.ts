import { ROLES, type Role } from '@/lib/types/domain';

/**
 * Route access rules. Pure and dependency-free: imported by proxy.ts AND by
 * server components (defence in depth — pages re-check with requireRole()).
 */

/** Day 0 mock session cookie (ADR-LeaveTrack-E001). Day 1 replaces how it is set, not its role. */
export const SESSION_COOKIE = 'mock-role';
export const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60;

export const LOGIN_PATH = '/login';
export const HOME_PATH = '/dashboard';
export const FORBIDDEN_PATH = '/forbidden';

const PUBLIC_PATHS = [LOGIN_PATH, '/api/health'] as const;

/** Most specific prefix first. Unlisted authenticated paths are open to every role. */
export const ROUTE_ROLES: ReadonlyArray<{ prefix: string; roles: readonly Role[] }> = [
  { prefix: '/approvals', roles: ['manager'] },
  { prefix: '/audit', roles: ['hr_admin'] },
  { prefix: '/policies', roles: ['hr_admin'] },
  { prefix: '/api/audit', roles: ['hr_admin'] },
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

/** Only allow same-origin relative paths as post-login redirect targets (no open redirect). */
export function safeRedirectPath(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) {
    return HOME_PATH;
  }
  if (value.startsWith('/\\') || isPublicPath(value.split('?')[0] ?? '')) return HOME_PATH;
  return value;
}
