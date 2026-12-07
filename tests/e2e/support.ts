import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/**
 * Helpers shared by the e2e specs (moved out of mobile.spec.ts in TASK-033, unchanged): signing
 * in, opening a page and waiting for it, and the checks every page must pass — no horizontal
 * scroll, 40px touch targets, no axe violations, no CSP violations, React hydrated.
 */

export type Role = 'employee' | 'manager' | 'hr_admin';

export async function signInAs(page: Page, role: Role) {
  // A real session the global setup created for this role's seeded user (ADR-LeaveTrack-E003) —
  // the same cookie the app sets once a sign-in code is checked.
  const token = process.env[`E2E_SESSION_${role.toUpperCase()}`];
  if (!token) throw new Error(`No e2e session for ${role} — did the global setup run?`);
  await page
    .context()
    .addCookies([
      { name: 'lt_session', value: token, url: test.info().project.use.baseURL!, httpOnly: true },
    ]);
}

/**
 * Navigate and wait until the page itself is on screen. Pages stream in behind
 * app/(app)/loading.tsx; measuring at the `load` event can catch the real content still hidden
 * (0×0), which would make every check below pass without looking at anything.
 */
export async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator('main h1')).toBeVisible();
  await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
}

export async function expectNoHorizontalScroll(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}

/**
 * Every rendered control is at least 40×40px — except links inside running text, and the calendar
 * grid's entries (`data-target="dense"`, TASK-041): those are held to WCAG 2.5.8's 24×24, because
 * the full-size list under the grid links to every one of them.
 */
export async function expectTouchTargets(page: Page) {
  const { small, inMain } = await page.evaluate(() => {
    const controls = [
      ...document.querySelectorAll<HTMLElement>(
        'a[href], button, input, select, textarea, summary',
      ),
    ].filter(
      (el) =>
        // Not rendered (display:none, the closed drawer), or visually hidden until focused
        // (the skip link). A rendered control with a 0×0 box still counts — and fails.
        el.checkVisibility({ visibilityProperty: true }) &&
        !el.closest('.sr-only') &&
        !el.closest('p'),
    );
    return {
      inMain: controls.filter((el) => el.closest('main')).length,
      small: controls
        .map((el) => {
          const box = el.getBoundingClientRect();
          return {
            control: `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? el.id).trim().slice(0, 30)}"`,
            width: Math.round(box.width),
            height: Math.round(box.height),
            min: el.dataset.target === 'dense' ? 24 : 40,
          };
        })
        .filter((target) => target.width < target.min || target.height < target.min),
    };
  });
  // Guard against a vacuous pass: the page's own controls were measured.
  expect(inMain).toBeGreaterThan(0);
  expect(small).toEqual([]);
}

export async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    results.violations.map(
      (v) =>
        `${v.id}: ${v.nodes.length} node(s) — ${v.nodes
          .slice(0, 3)
          .map((node) => `${node.target.join(' ')} ${node.any[0]?.message ?? ''}`)
          .join(' | ')}`,
    ),
  ).toEqual([]);
}

/** Record every CSP violation on the page (an init script runs outside the page's CSP). */
export async function watchViolations(page: Page) {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __csp: string[] }).__csp = seen;
    document.addEventListener('securitypolicyviolation', (event) =>
      seen.push(`${event.violatedDirective} ${event.blockedURI || 'inline'}`),
    );
  });
  const console: string[] = [];
  page.on('console', (message) => {
    if (/content security policy/i.test(message.text())) console.push(message.text());
  });
  return async () => [
    ...(await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)),
    ...console.splice(0),
  ];
}

/** React attached itself to the page: Next's scripts ran (they carry the nonce). */
export async function expectHydrated(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => Object.keys(document.body).some((key) => key.startsWith('__react'))),
    )
    .toBe(true);
}
