import { expect, test, type Page } from '@playwright/test';
import { REQUEST_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { E2E_OUTAGE_URL } from './config';
import {
  expectHydrated,
  expectNoAxeViolations,
  expectNoHorizontalScroll,
  expectTouchTargets,
  open,
  signInAs,
  watchViolations,
  type Role,
} from './support';

/**
 * TASK-033 AC1 (backlog #4) — every page, as each role sees it, at a tablet (768px) and a desktop
 * (1280px) width, in light and dark: axe finds nothing (WCAG 2.2 AA), nothing scrolls sideways,
 * the page hydrates with no CSP violation, and at tablet width every control is a 40px target.
 * Phones (320/375px) are mobile.spec.ts. Read-only — nothing is submitted, decided or imported —
 * so these run in parallel (the `pages` project, before the phone projects change any data).
 *
 * A new page goes in VIEWS.
 */

test.describe.configure({ mode: 'parallel' });

interface View {
  name: string;
  role: Role | null;
  path: string;
  /** Another server: the outage page lives on the one whose database is down (TASK-030). */
  baseUrl?: string;
  /** Anything to do once the page is open, e.g. open a dialog. */
  then?: (page: Page) => Promise<void>;
}

const VIEWS: View[] = [
  { name: 'sign-in', role: null, path: '/login' },
  { name: 'not found', role: null, path: '/no-such-page' },
  { name: 'employee home', role: 'employee', path: '/dashboard' },
  { name: 'my requests', role: 'employee', path: '/requests' },
  {
    // Opened, never confirmed: the sweep is read-only (TASK-036).
    name: 'the cancel dialog',
    role: 'employee',
    path: '/requests',
    then: async (page) => {
      await page
        .getByRole('button', { name: /^Cancel request:/ })
        .first()
        .click();
      const dialog = page.getByRole('dialog', { name: 'Cancel this request?' });
      await expect(dialog).toBeVisible();
      await dialog.evaluate((element) =>
        Promise.all(
          element.getAnimations({ subtree: true }).map((animation) => animation.finished),
        ),
      );
    },
  },
  { name: 'new request', role: 'employee', path: '/requests/new' },
  {
    // TASK-046: opened, never sent — the sweep is read-only. Approvals also shows the seeded
    // CTO claim card (TASK-047).
    name: 'the Credit CTO dialog (manager)',
    role: 'manager',
    path: '/approvals',
    then: async (page) => {
      await expect(page.getByText('CTO claim', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Credit CTO' }).click();
      const dialog = page.getByRole('dialog', { name: 'Credit CTO' });
      await expect(dialog).toBeVisible();
      await dialog.evaluate((element) =>
        Promise.all(
          element.getAnimations({ subtree: true }).map((animation) => animation.finished),
        ),
      );
    },
  },
  // TASK-041: your own pending request (with Cancel), and a manager's view of a decided one.
  {
    name: 'a request — your own, pending',
    role: 'employee',
    path: `/requests/${REQUEST_IDS.mayaPendingVacation}`,
  },
  {
    name: 'a request — a report’s, rejected (manager)',
    role: 'manager',
    path: `/requests/${REQUEST_IDS.mayaRejectedUnpaid}`,
  },
  {
    name: 'a request you can’t open',
    role: 'employee',
    path: `/requests/${REQUEST_IDS.liamPendingVacation}`,
  },
  { name: 'balance', role: 'employee', path: '/balance' },
  { name: 'forbidden (an employee on the audit page)', role: 'employee', path: '/audit' },
  { name: 'manager home', role: 'manager', path: '/dashboard' },
  { name: 'approvals', role: 'manager', path: '/approvals' },
  { name: 'calendar — my team (manager)', role: 'manager', path: '/calendar?view=team' },
  { name: 'calendar — mine (employee)', role: 'employee', path: '/calendar' },
  { name: 'calendar — HR’s own', role: 'hr_admin', path: '/calendar' },
  { name: 'calendar — people I review (HR)', role: 'hr_admin', path: '/calendar?view=team' },
  {
    name: 'the reject dialog',
    role: 'manager',
    path: '/approvals',
    then: async (page) => {
      // A leave request's card, not the seeded CTO claim's (TASK-047).
      await page
        .locator('article')
        .filter({ hasNotText: 'CTO claim' })
        .getByRole('button', { name: 'Reject' })
        .first()
        .click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      // It fades in (150ms): axe must see its settled colours, not a blend halfway through.
      await dialog.evaluate((element) =>
        Promise.all(
          element.getAnimations({ subtree: true }).map((animation) => animation.finished),
        ),
      );
    },
  },
  { name: 'HR home', role: 'hr_admin', path: '/dashboard' },
  { name: 'audit report', role: 'hr_admin', path: '/audit' },
  { name: 'one person’s history', role: 'hr_admin', path: `/audit?userId=${USER_IDS.maya}` },
  // TASK-048: HR's CTO record.
  { name: 'CTO record (HR)', role: 'hr_admin', path: '/audit/cto' },
  { name: 'leave policies', role: 'hr_admin', path: '/policies' },
  { name: 'staff import', role: 'hr_admin', path: '/staff' },
  {
    name: 'temporarily unavailable',
    role: null,
    path: '/dashboard',
    baseUrl: E2E_OUTAGE_URL,
  },
];

const WIDTHS = [
  { label: 'tablet', viewport: { width: 768, height: 1024 } },
  { label: 'desktop', viewport: { width: 1280, height: 800 } },
] as const;

for (const view of VIEWS) {
  for (const { label, viewport } of WIDTHS) {
    for (const colorScheme of ['light', 'dark'] as const) {
      test(`${view.name} — ${label} ${viewport.width}px, ${colorScheme}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.emulateMedia({ colorScheme });
        const violations = await watchViolations(page);
        if (view.baseUrl) {
          // The outage page needs a session cookie, so the proxy has to ask the database.
          await page
            .context()
            .addCookies([
              { name: 'lt_session', value: 'a'.repeat(43), url: view.baseUrl, httpOnly: true },
            ]);
          await page.goto(`${view.baseUrl}${view.path}`);
          await expect(page.locator('main h1')).toBeVisible();
        } else {
          if (view.role) await signInAs(page, view.role);
          await open(page, view.path);
        }
        await expectHydrated(page);
        // Guard against a vacuous pass: the theme really is the one under test. With no lt_theme
        // cookie the page "matches the device", so the dark tokens follow prefers-color-scheme;
        // a saved theme is tests/e2e/theme.spec.ts (TASK-034).
        expect(
          await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme),
        ).toBe(colorScheme);
        await view.then?.(page);

        await expectNoAxeViolations(page);
        await expectNoHorizontalScroll(page);
        // Tablets are touch screens; a desktop has a pointer.
        if (label === 'tablet') await expectTouchTargets(page);
        expect(await violations()).toEqual([]);
      });
    }
  }
}
