import { describe, expect, it } from 'vitest';
import {
  canAccess,
  HOME_PATH,
  isPublicPath,
  isRole,
  requiredRolesFor,
  safeRedirectPath,
} from '@/lib/auth/access';
import { NAV_ITEMS } from '@/components/layout/nav-items';

describe('route access rules', () => {
  it('treats only login and health as public', () => {
    expect(isPublicPath('/login')).toBe(true);
    expect(isPublicPath('/api/health')).toBe(true);
    expect(isPublicPath('/dashboard')).toBe(false);
    expect(isPublicPath('/loginx')).toBe(false);
    // The accrual job authenticates with CRON_SECRET in its handler (TASK-017); nothing else
    // under /api/jobs is opened by it.
    expect(isPublicPath('/api/jobs/accrual')).toBe(true);
    expect(isPublicPath('/api/jobs/accrual-x')).toBe(false);
    expect(isPublicPath('/api/jobs/prune')).toBe(true);
    expect(isPublicPath('/api/jobs/prune-x')).toBe(false);
    expect(isPublicPath('/api/jobs')).toBe(false);
    // Browser error reports come from any page, the sign-in page included (TASK-032).
    expect(isPublicPath('/api/client-errors')).toBe(true);
    expect(isPublicPath('/api/client-errors-x')).toBe(false);
    expect(isPublicPath('/api/jobs/other')).toBe(false);
  });

  it('restricts approvals to managers and HR, and admin pages to HR', () => {
    expect(canAccess('/approvals', 'manager')).toBe(true);
    expect(canAccess('/approvals', 'hr_admin')).toBe(true); // people with no manager (TASK-013)
    expect(canAccess('/approvals', 'employee')).toBe(false);
    expect(canAccess('/api/leave-requests', 'employee')).toBe(true); // scope is checked in the route
    expect(canAccess('/audit', 'hr_admin')).toBe(true);
    expect(canAccess('/audit', 'manager')).toBe(false);
    expect(canAccess('/policies/123', 'employee')).toBe(false);
    expect(canAccess('/api/audit/abc', 'manager')).toBe(false);
  });

  it('opens the team calendar to managers only (TASK-035 AC2)', () => {
    expect(canAccess('/calendar', 'manager')).toBe(true);
    expect(requiredRolesFor('/calendar')).toEqual(['manager']);
    expect(canAccess('/calendar', 'employee')).toBe(false);
    expect(canAccess('/calendar', 'hr_admin')).toBe(false); // HR reviews people with no manager
    expect(NAV_ITEMS.find((item) => item.href === '/calendar')).toMatchObject({
      roles: ['manager'],
      group: 'team',
    });
    // Not a bottom tab: a manager's five tabs are full (tests/e2e/mobile.spec.ts).
    expect(NAV_ITEMS.find((item) => item.href === '/calendar')?.tab).toBeUndefined();
  });

  it('opens unlisted authenticated pages to every role', () => {
    expect(requiredRolesFor('/dashboard')).toBeNull();
    expect(canAccess('/requests/new', 'employee')).toBe(true);
  });

  it('only accepts known roles', () => {
    expect(isRole('manager')).toBe(true);
    expect(isRole('admin')).toBe(false);
    expect(isRole(undefined)).toBe(false);
  });

  it('keeps navigation in sync with route rules', () => {
    for (const item of NAV_ITEMS) {
      for (const role of ['employee', 'manager', 'hr_admin'] as const) {
        if (item.roles.includes(role)) expect(canAccess(item.href, role)).toBe(true);
      }
    }
  });
});

describe('safeRedirectPath', () => {
  it('allows same-origin relative paths', () => {
    expect(safeRedirectPath('/approvals?view=decided')).toBe('/approvals?view=decided');
  });

  it('normalises the path it returns', () => {
    expect(safeRedirectPath('/requests/../balance#top')).toBe('/balance#top');
  });

  it.each([
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    // Review fix 2: URL parsers strip tabs/newlines, turning these into //evil.example.
    '/\t/evil.example',
    '/\n/evil.example',
    '/\r/evil.example',
    '/ /evil.example',
    '/login',
    '/login?next=/x',
    undefined,
    42,
  ])('rejects %j', (value) => {
    expect(safeRedirectPath(value)).toBe(HOME_PATH);
  });
});
