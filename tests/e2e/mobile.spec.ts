import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { LEAVE_TYPE_IDS, REQUEST_IDS } from '@/lib/mock/fixtures';
import { addDays, todayISO } from '@/lib/utils/dates';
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
 * TASK-016 — mobile pass (US-06 / BR-05), on a 375px iPhone profile and a 320px phone.
 * AC1: the submit form is fully usable at 375px with no horizontal scroll.
 * AC2: the balance page renders without a desktop-only layout.
 * Plus the AGENTS.md mobile rules: touch targets ≥ 40px, the bottom nav, and an axe scan.
 */

/**
 * Different dates per project and per attempt, so no two submissions overlap (409): the database
 * is reset once per run, and a CI retry must fail on its own first error, not on the earlier
 * attempt's request.
 */
function requestDates(): { start: string; end: string } {
  const { project, retry } = test.info();
  const start = new Date(project.name === 'mobile-320' ? '2027-05-03' : '2027-04-05');
  start.setUTCDate(start.getUTCDate() + 7 * retry);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 2);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

test.describe('AC1 — the submit form at phone width', () => {
  test.beforeEach(async ({ page }) => {
    await signInAs(page, 'employee');
    await open(page, '/requests/new');
  });

  test('every field is usable with no horizontal scroll, and a request submits', async ({
    page,
  }) => {
    await expectNoHorizontalScroll(page);
    const { start, end } = requestDates();

    await page.getByLabel('Leave type').selectOption({ label: 'Vacation' });
    await page.getByLabel('Start date').fill(start);
    await page.getByLabel('End date').fill(end);
    await page.getByLabel('Reason').fill('Mobile e2e check');
    await expectNoHorizontalScroll(page);

    await page.getByRole('button', { name: 'Submit request' }).tap();
    await expect(page.getByText('Request submitted')).toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  test('a failed submit moves focus to the first invalid field, on screen', async ({ page }) => {
    await page.getByRole('button', { name: 'Submit request' }).tap();
    const start = page.getByLabel('Start date');
    await expect(start).toBeFocused();
    await expect(start).toBeInViewport();
  });

  test('controls are at least 40px and pass an accessibility scan', async ({ page }) => {
    await expectTouchTargets(page);
    await expectNoAxeViolations(page);
  });

  test('nothing is trapped behind the bottom nav when scrolled to the end', async ({ page }) => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const navTop = await page
      .getByRole('navigation', { name: 'Quick' })
      .evaluate((nav) => nav.getBoundingClientRect().top);
    const contentBottom = await page
      .locator('main > *')
      .last()
      .evaluate((el) => el.getBoundingClientRect().bottom);
    expect(contentBottom).toBeLessThanOrEqual(navTop);
  });
});

test.describe('AC2 — the balance page on a phone', () => {
  test('renders one column of balance cards, no table, no horizontal scroll', async ({ page }) => {
    await signInAs(page, 'employee');
    await open(page, '/balance');
    await expectNoHorizontalScroll(page);
    // Tables stack into cards on phones: the CTO credits list too (TASK-045).
    await expect(page.locator('main table').filter({ visible: true })).toHaveCount(0);

    const lefts: number[] = [];
    for (const type of ['Vacation', 'Sick', 'Unpaid', 'CTO']) {
      const card = page.getByRole('heading', { name: `${type} balance` }).locator('..');
      await expect(card).toBeVisible();
      lefts.push((await card.boundingBox())!.x);
    }
    expect(new Set(lefts).size).toBe(1);
    // CTO: earned as credits — at least one usable (the global setup credits Maya a week ago).
    await expect(page.getByRole('heading', { name: 'CTO credits' })).toBeVisible();
    await expect(page.getByText('Usable').filter({ visible: true }).first()).toBeVisible();
    // …and requested like any type: the server refuses more than you've earned (TASK-048).
    await open(page, '/requests/new');
    await expect(page.getByLabel('Leave type').locator('option', { hasText: 'CTO' })).toHaveCount(
      1,
    );
    await open(page, '/balance');

    await expectTouchTargets(page);
    await expectNoAxeViolations(page);
  });
});

test.describe('touch targets on the other employee pages', () => {
  for (const path of ['/dashboard', '/requests']) {
    test(`${path}: every control is at least 40px`, async ({ page }) => {
      await signInAs(page, 'employee');
      await open(page, path);
      await expectNoHorizontalScroll(page);
      await expectTouchTargets(page);
    });
  }
});

test.describe('paging (TASK-024)', () => {
  test('My requests: one page with its counts, no pager under 20, a bad page link explained', async ({
    page,
  }) => {
    await signInAs(page, 'employee');
    await open(page, '/requests');
    // The seeded employee has a handful (earlier tests submit more): one page, so no pager.
    await expect(page.getByRole('navigation', { name: 'Pages of requests' })).toHaveCount(0);
    // The tab counts come from SQL now — they still add up. Cancelled requests (TASK-036) have no
    // tab of their own: they're under All, so count their rows on this one page.
    const count = async (name: RegExp) =>
      Number((await page.getByRole('link', { name }).textContent())?.match(/\d+/)?.[0]);
    const all = await count(/^All/);
    expect(all).toBeGreaterThanOrEqual(4);
    const cancelled = await page
      .locator('main')
      .getByText(/^Cancelled on /)
      .filter({ visible: true })
      .count();
    expect(
      (await count(/^Pending/)) +
        (await count(/^Approved/)) +
        (await count(/^Rejected/)) +
        cancelled,
    ).toBe(all);
    // A tampered or stale page link explains itself and offers the way back.
    await open(page, '/requests?cursor=not-a-real-page');
    await expect(page.getByText(/That page link is out of date/)).toBeVisible();
    await page.getByRole('link', { name: 'Newest' }).tap();
    await expect(page).toHaveURL(/\/requests$/);
    await expectNoHorizontalScroll(page);
    await expectTouchTargets(page);
    await expectNoAxeViolations(page);
  });
});

test.describe('sign-in page (TASK-019)', () => {
  test('asks for an email only, with 40px controls and no accessibility violations', async ({
    page,
  }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in to LeaveTrack');
    await expect(page.getByLabel('Work email')).toBeEnabled();
    await expect(page.getByRole('radio')).toHaveCount(0);
    await expectNoHorizontalScroll(page);
    await expectTouchTargets(page);
    await expectNoAxeViolations(page);
  });

  test('sends a signed-out visitor to /login, and a signed-in one past it', async ({ page }) => {
    await page.goto('/balance');
    await expect(page).toHaveURL(/\/login\?next=%2Fbalance$/);
    await signInAs(page, 'employee');
    await page.goto('/login');
    await expect(page).toHaveURL(/\/dashboard$/);
    // The session is the seeded employee's, read from the database (not from the cookie).
    await expect(page.locator('main h1')).toHaveText(/Maya/);
  });

  test('Sign out on a page whose session has already ended lands on /login, not an error', async ({
    page,
  }) => {
    // Sentry: "An unexpected response was received from the server" on /dashboard. The session
    // ended (8 hours, or a second click) while the page was open. The shared e2e session is never
    // revoked here: the cookie is dropped first, which is the same case.
    await signInAs(page, 'employee');
    await open(page, '/dashboard');
    await page.context().clearCookies();
    await page
      .getByRole('navigation', { name: 'Quick' })
      .getByRole('button', { name: 'Menu' })
      .tap();
    await page
      .getByRole('dialog', { name: 'Navigation' })
      .getByRole('button', { name: 'Sign out' })
      .tap();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in to LeaveTrack');
  });
});

test.describe('staff import (TASK-020)', () => {
  test('HR previews the staff list on a phone: 40px controls, no scroll, no axe violations', async ({
    page,
  }) => {
    await signInAs(page, 'hr_admin');
    await open(page, '/staff');
    await expectNoHorizontalScroll(page);
    await expectTouchTargets(page);
    await expectNoAxeViolations(page);

    // The seeded org plus a second HR admin: one person to add, nothing else. Preview only —
    // the other tests rely on the seeded staff.
    await page.getByLabel('Staff list (CSV)').setInputFiles('tests/e2e/fixtures/staff.csv');
    await page.getByRole('button', { name: 'Preview changes' }).tap();
    await expect(page.getByRole('button', { name: 'Import staff list' })).toBeVisible();
    await expect(page.getByText('Added', { exact: true }).locator('..')).toContainText('1');
    await expect(page.getByText('Unchanged', { exact: true }).locator('..')).toContainText('10');
    // The "Added (1)" disclosure is a control too.
    await page.getByText('Added (1)').tap();
    await expect(page.getByText('hugo.hale@example.com')).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectTouchTargets(page);
    await expectNoAxeViolations(page);
  });

  test('an employee can’t open the staff page', async ({ page }) => {
    await signInAs(page, 'employee');
    await page.goto('/staff');
    await expect(page).toHaveURL(/\/forbidden$/);
  });
});

test.describe('early accrual preview (TASK-052)', () => {
  test('HR previews next month’s accrual on a phone, without running it', async ({ page }) => {
    await signInAs(page, 'hr_admin');
    await open(page, '/dashboard');
    const tool = page.getByRole('region', { name: 'Demo: next month’s accrual' });
    await tool.getByRole('button', { name: 'Preview next month’s accrual' }).tap();
    await expect(tool.getByRole('button', { name: /accrual now$/ })).toBeVisible();
    await expect(tool.getByText(/at the current rates/)).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectTouchTargets(page);
    await expectNoAxeViolations(page);
  });
});

test.describe('leave policies (TASK-022)', () => {
  test('the bulk bar shows the typed rate a year, and nothing is saved by typing (TASK-051)', async ({
    page,
  }) => {
    await signInAs(page, 'hr_admin');
    await open(page, '/policies');
    for (const name of ['Select Maya Santos', 'Select Liam Chen']) {
      await page.getByRole('checkbox', { name }).filter({ visible: true }).tap();
    }
    const bulk = page.getByRole('form', { name: 'Set one rate for the selected people' });
    const rate = bulk.getByLabel('Days per month');
    await rate.fill('0.43');
    await expect(rate).toHaveAccessibleDescription('= 5.16 days a year');
    await rate.fill('9');
    await expect(rate).not.toHaveAccessibleDescription(/a year/);
    await rate.fill('1.25');
    await expect(rate).toHaveAccessibleDescription('= 15 days a year');
    await expectNoHorizontalScroll(page);
    await expectTouchTargets(page);
    await expectNoAxeViolations(page);
  });

  test('HR edits a rate on a phone and sees it in Recent changes', async ({ page }) => {
    await signInAs(page, 'hr_admin');
    await open(page, '/policies');
    await expectNoHorizontalScroll(page);
    await expectTouchTargets(page);
    await expectNoAxeViolations(page);

    await page
      .getByRole('button', { name: 'Edit Aisha Bello’s rates' })
      .filter({ visible: true })
      .tap();
    const dialog = page.getByRole('dialog', { name: 'Aisha Bello’s monthly accrual' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel(/Unpaid/)).toHaveCount(0); // AC3
    // Measure once it has finished fading in — mid-animation text is semi-transparent.
    await dialog.evaluate((el) =>
      // A re-render can cancel an animation, which rejects `finished` — that's fine too.
      Promise.all(
        el
          .getAnimations({ subtree: true })
          .map((animation) => animation.finished.catch(() => undefined)),
      ),
    );
    await expectTouchTargets(page);
    await expectNoAxeViolations(page);

    // A rate that differs from whatever is there now — so a re-run or a CI retry still makes a
    // real change (the database is reset once per run, not per attempt).
    const vacation = dialog.getByLabel('Vacation (days per month)');
    const now = Number(await vacation.inputValue());
    const rate = String(Number((now + 0.25 > 5 ? 1 : now + 0.25).toFixed(2)));
    await vacation.fill(rate);
    await dialog.getByRole('button', { name: 'Save' }).tap();
    await expect(page.getByText(/Saved 1 rate change/)).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByText(new RegExp(`Aisha Bello · Vacation:.*→ ${rate} d`)).filter({ visible: true }),
    ).toBeVisible();
    await expectNoHorizontalScroll(page);
  });
});

test.describe('monitoring (TASK-023)', () => {
  test('HR sees the Monitoring card on a phone; reporting is off without a DSN', async ({
    page,
  }) => {
    await signInAs(page, 'hr_admin');
    await open(page, '/dashboard');
    const card = page.getByRole('region', { name: 'Monitoring' });
    await expect(card).toContainText('Off');
    await expect(card).toContainText('Error reporting isn’t set up yet');
    await expect(card).toContainText('November 2026'); // the seeded last accrual
    await expect(page.getByRole('button', { name: 'Send a test error' })).toBeDisabled();
    await expectNoHorizontalScroll(page);
    await expectTouchTargets(page);
    await expectNoAxeViolations(page);
  });

  test('an employee has no Monitoring card and can’t send a test error', async ({ page }) => {
    await signInAs(page, 'employee');
    await open(page, '/dashboard');
    await expect(page.getByRole('heading', { name: 'Monitoring' })).toHaveCount(0);
    const response = await page.request.post('/api/ops/test-error', { data: {} });
    expect(response.status()).toBe(403);
  });
});

test.describe('abuse limits (TASK-027)', () => {
  test('over the submit limit, the form shows the server’s message on the phone', async ({
    page,
  }) => {
    // The 429 itself is proven against Postgres (tests/db/rate-limits.db.test.ts); this checks
    // what the person sees. Only POST is answered here, so the page itself loads normally.
    await page.route('**/api/leave-requests', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({
            status: 429,
            headers: { 'Retry-After': '1200' },
            json: {
              success: false,
              error: {
                code: 'RATE_LIMITED',
                message: 'You’re doing that too often — try again in 20 minutes.',
              },
            },
          })
        : route.continue(),
    );
    await signInAs(page, 'employee');
    await open(page, '/requests/new');
    const { start, end } = requestDates();
    await page.getByLabel('Leave type').selectOption({ label: 'Vacation' });
    await page.getByLabel('Start date').fill(start);
    await page.getByLabel('End date').fill(end);
    await page.getByLabel('Reason').fill('Rate limit check');
    await page.getByRole('button', { name: 'Submit request' }).tap();
    await expect(page.getByText(/too often — try again in 20 minutes/)).toBeVisible();
    await expectNoHorizontalScroll(page);
  });
});

test.describe('API hardening (TASK-028)', () => {
  test('real pages and API responses carry the security headers; a wrong method is a 405 envelope', async ({
    page,
  }) => {
    await signInAs(page, 'employee');
    const pageResponse = await page.goto('/dashboard');
    const apiResponse = await page.request.get('/api/leave-requests?scope=mine');
    expect(pageResponse!.headers()['content-security-policy']).toMatch(/'nonce-/);
    expect(apiResponse.headers()['content-security-policy']).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
    for (const response of [pageResponse!, apiResponse]) {
      const headers = response.headers();
      expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(headers['x-content-type-options']).toBe('nosniff');
      expect(headers['x-frame-options']).toBe('DENY');
      expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
      expect(headers['access-control-allow-origin']).toBeUndefined();
    }
    const wrong = await page.request.delete('/api/leave-requests');
    expect(wrong.status()).toBe(405);
    expect(wrong.headers()['allow']).toBe('GET, POST');
    expect((await wrong.json()).error.code).toBe('METHOD_NOT_ALLOWED');
    // A write from another site is refused, even with a valid session cookie.
    const forged = await page.request.post('/api/leave-requests', {
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      data: {},
    });
    expect(forged.status()).toBe(403);
  });
});

test.describe('Content-Security-Policy (TASK-029)', () => {
  const PAGES: Array<[Role | null, string[]]> = [
    [null, ['/login']],
    [
      'employee',
      [
        '/dashboard',
        '/requests',
        '/requests/new',
        `/requests/${REQUEST_IDS.mayaPendingVacation}`,
        '/balance',
        '/audit',
        '/no-such-page',
      ],
    ],
    ['manager', ['/approvals', '/calendar']],
    ['hr_admin', ['/audit', '/policies', '/staff']],
  ];

  test('every page runs with no CSP violation — at this phone width and 1440, light and dark (AC2)', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const violations = await watchViolations(page);
    const phone = page.viewportSize()!;
    for (const [role, paths] of PAGES) {
      await page.context().clearCookies();
      if (role) await signInAs(page, role);
      for (const viewport of [phone, { width: 1440, height: 900 }]) {
        await page.setViewportSize(viewport);
        for (const colorScheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme });
          for (const path of paths) {
            await page.goto(path);
            await expect(page.locator('main h1')).toBeVisible();
            await expectHydrated(page);
            expect(await violations(), `${path} at ${viewport.width}px, ${colorScheme}`).toEqual(
              [],
            );
          }
        }
      }
    }
  });

  test('forms, a dialog and client-side navigation run with no CSP violation (code review)', async ({
    page,
  }) => {
    const violations = await watchViolations(page);
    await signInAs(page, 'employee');
    await open(page, '/requests/new');
    await expectHydrated(page);
    // A failed submit runs the shared zod schemas in the browser (jitless — no eval).
    await page.getByRole('button', { name: 'Submit request' }).tap();
    await expect(page.getByLabel('Start date')).toBeFocused();
    // A client-side navigation loads the next page's code through 'strict-dynamic'.
    await page.evaluate(
      () => ((window as unknown as { __sameDocument: boolean }).__sameDocument = true),
    );
    await page
      .getByRole('link', { name: 'Balance', exact: true })
      .filter({ visible: true })
      .first()
      .tap();
    await expect(page).toHaveURL(/\/balance$/);
    await expect(page.locator('main h1')).toBeVisible();
    expect(
      await page.evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument),
    ).toBe(true);
    expect(await violations(), 'employee: form and navigation').toEqual([]);

    await page.context().clearCookies();
    await signInAs(page, 'manager');
    await open(page, '/approvals');
    await expectHydrated(page);
    // A leave request's card, not the seeded CTO claim's (TASK-047).
    await page
      .locator('article')
      .filter({ hasNotText: 'CTO claim' })
      .getByRole('button', { name: 'Reject' })
      .first()
      .tap();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel(/Reason for rejection/)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expect(await violations(), 'manager: the reject dialog').toEqual([]);
  });

  test('a script injected into the page doesn’t run — Next’s own still do (AC3)', async ({
    page,
  }) => {
    const violations = await watchViolations(page);
    await signInAs(page, 'employee');
    // A stored-XSS stand-in: the server's real HTML and headers, with a script added that has no
    // nonce — exactly what an injection would produce.
    await page.route('**/dashboard', async (route) => {
      const response = await route.fetch();
      const html = (await response.text()).replace(
        '</body>',
        '<script>window.__pwned = "inline"</script></body>',
      );
      await route.fulfill({ response, body: html });
    });
    const response = await page.goto('/dashboard');
    expect(response!.headers()['content-security-policy']).toMatch(
      /script-src 'self' 'nonce-[^']+' 'strict-dynamic'(;|$)/,
    );
    await expect(page.locator('main h1')).toBeVisible();
    await expectHydrated(page);
    // An inline event handler slipped into the DOM is blocked too.
    await page.evaluate(() =>
      document.body.insertAdjacentHTML(
        'beforeend',
        '<img alt="" src="/no-such-image.png" onerror="window.__pwned = \'handler\'">',
      ),
    );
    await expect.poll(async () => (await violations()).join('\n')).toMatch(/script-src/);
    expect(
      await page.evaluate(() => (window as unknown as { __pwned?: string }).__pwned),
    ).toBeUndefined();
  });
});

test.describe('UI polish (TASK-026)', () => {
  test('My requests: every status tab visible on the phone, none cut off, all 40px', async ({
    page,
  }) => {
    await signInAs(page, 'employee');
    await open(page, '/requests');
    const width = page.viewportSize()!.width;
    const tabs = page.getByRole('navigation', { name: 'Filter by status' }).getByRole('link');
    await expect(tabs).toHaveCount(4);
    for (const tab of await tabs.all()) {
      const box = (await tab.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.height).toBeGreaterThanOrEqual(40);
    }
    await expectNoHorizontalScroll(page);
    await expectTouchTargets(page);
  });

  test('a manager rejecting starts typing the reason straight away (#32)', async ({ page }) => {
    await signInAs(page, 'manager');
    await open(page, '/approvals');
    // A leave request's card, not the seeded CTO claim's (TASK-047).
    await page
      .locator('article')
      .filter({ hasNotText: 'CTO claim' })
      .getByRole('button', { name: 'Reject' })
      .first()
      .tap();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel(/Reason for rejection/)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('HR: “Decided this month” opens this month’s audit report', async ({ page }) => {
    await signInAs(page, 'hr_admin');
    const before = todayISO();
    await open(page, '/dashboard');
    const tile = page.getByRole('link', { name: /Decided this month/ });
    // Manila's month and today, as the count uses (TASK-038 AC3). Read before and after the page
    // loads, so a run across Manila midnight accepts either day (code review).
    const href = (today: string) => `/audit?from=${today.slice(0, 8)}01&to=${today}`;
    const actual = await tile.getAttribute('href');
    expect([href(before), href(todayISO())]).toContain(actual);
  });
});

test.describe('bottom nav (#5)', () => {
  async function newTabOffset(page: Page) {
    const viewport = page.viewportSize()!;
    const box = (await page
      .getByRole('navigation', { name: 'Quick' })
      .locator('a[href="/requests/new"]')
      .boundingBox())!;
    return Math.abs(box.x + box.width / 2 - viewport.width / 2);
  }

  test('an employee gets a Menu tab, so New is centred; Menu opens the drawer', async ({
    page,
  }) => {
    await signInAs(page, 'employee');
    await open(page, '/dashboard');
    const nav = page.getByRole('navigation', { name: 'Quick' });
    await expect(nav.getByRole('listitem')).toHaveCount(5);
    expect(await newTabOffset(page)).toBeLessThanOrEqual(2);

    const menu = nav.getByRole('button', { name: 'Menu' });
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await menu.tap();
    const drawer = page.getByRole('dialog', { name: 'Navigation' });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('link', { name: 'Balance' })).toBeVisible();
    // The drawer is how an employee reaches everything else on a phone, Sign out included.
    await expectTouchTargets(page);
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await expectTouchTargets(page);
  });

  test('a drawer left open closes when the screen widens to the desktop layout', async ({
    page,
  }) => {
    await signInAs(page, 'employee');
    await open(page, '/dashboard');
    await page
      .getByRole('navigation', { name: 'Quick' })
      .getByRole('button', { name: 'Menu' })
      .tap();
    await expect(page.getByRole('dialog', { name: 'Navigation' })).toBeVisible();

    // A tablet rotating past 1024px: the top bar (and the drawer in it) is hidden there, so a
    // modal left open would make the whole page inert with nothing on screen to close it.
    await page.setViewportSize({ width: 1100, height: 800 });
    await expect(page.locator(`dialog#nav-drawer`)).not.toHaveAttribute('open');
    await page.locator('aside').getByRole('link', { name: 'Balance' }).click({ timeout: 3000 });
    await expect(page).toHaveURL(/\/balance$/);
  });

  test('a manager keeps five tabs and no Menu tab', async ({ page }) => {
    await signInAs(page, 'manager');
    await open(page, '/dashboard');
    const nav = page.getByRole('navigation', { name: 'Quick' });
    await expect(nav.getByRole('listitem')).toHaveCount(5);
    await expect(nav.getByRole('button', { name: 'Menu' })).toHaveCount(0);
    expect(await newTabOffset(page)).toBeLessThanOrEqual(2);
  });
});

test.describe('calendar (TASK-035, TASK-039)', () => {
  test('a manager opens Calendar from the menu, switches to My team, and reads a day-by-day list', async ({
    page,
  }) => {
    await signInAs(page, 'manager');
    await open(page, '/dashboard');
    // "Out this week" goes straight to the team tab (TASK-039 AC3).
    await expect(page.getByRole('link', { name: 'Team calendar' })).toHaveAttribute(
      'href',
      '/calendar?view=team',
    );
    await page.getByRole('button', { name: 'Open navigation' }).tap();
    await page
      .getByRole('dialog', { name: 'Navigation' })
      .getByRole('link', { name: 'Calendar' })
      .tap();
    await expect(page).toHaveURL(/\/calendar$/);
    await expect(page.locator('main h1')).toHaveText('Calendar');
    // A manager lands on their own calendar (decision 4a), with the team one a tab away.
    const tabs = page.getByRole('navigation', { name: 'Whose leave' });
    await expect(tabs.getByRole('link', { name: 'Mine' })).toHaveAttribute('aria-current', 'page');
    await tabs.getByRole('link', { name: 'My team' }).tap();
    await expect(page).toHaveURL(/\/calendar\?view=team&month=\d{4}-\d{2}$/);

    // The global setup gives Daniel's team leave this month, whatever day the suite runs. Phones
    // get the list, not the grid.
    await expect(page.getByRole('table')).toBeHidden();
    await expect(page.locator('main ol > li').first()).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectTouchTargets(page);
    await expectNoAxeViolations(page);

    // Next month keeps the tab — both are in the address.
    await page.getByRole('link', { name: /^Next/ }).tap();
    await expect(page).toHaveURL(/\/calendar\?view=team&month=\d{4}-\d{2}$/);
    await expect(page.getByRole('link', { name: 'This month' })).toBeVisible();
  });

  test('HR switches to the people they review, keeping the month (TASK-040)', async ({ page }) => {
    await signInAs(page, 'hr_admin');
    await open(page, '/calendar');
    const tabs = page.getByRole('navigation', { name: 'Whose leave' });
    await expect(tabs.getByRole('link', { name: 'Mine' })).toHaveAttribute('aria-current', 'page');
    await tabs.getByRole('link', { name: 'People I review' }).tap();
    await expect(page).toHaveURL(/\/calendar\?view=team&month=\d{4}-\d{2}$/);
    await expect(page.getByText(/the people you review — everyone with no manager/)).toBeVisible();
    // The global setup gives Daniel (a manager, so HR reviews him) a day off this month.
    await expect(page.locator('main ol').getByText('Daniel Okafor').first()).toBeVisible();
    await expect(tabs.getByRole('link', { name: 'People I review' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expectNoHorizontalScroll(page);
    await expectTouchTargets(page);
    await expectNoAxeViolations(page);
  });

  test('an employee asking for the team calendar gets their own, with no team tab (AC2)', async ({
    page,
  }) => {
    await signInAs(page, 'employee');
    await open(page, '/calendar?view=team');
    await expect(page.locator('main h1')).toHaveText('Calendar');
    await expect(page.getByText('Your approved and pending leave.')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Whose leave' })).toHaveCount(0);
    await expectNoHorizontalScroll(page);
    await expectNoAxeViolations(page);
  });

  test('a bad month in the address shows this month and says so (AC3)', async ({ page }) => {
    await signInAs(page, 'manager');
    // Two months in the address: the first is the one checked (code review).
    await open(page, '/calendar?month=1999-01&month=2026-12');
    await expect(page.getByRole('status').filter({ hasText: '12 months' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'This month' })).toHaveCount(0);
  });
});

test.describe('an iPad in landscape (#64)', () => {
  // 1024px is the desktop layout, but on a touch screen: controls stay 40px there too.
  for (const [role, path] of [
    ['employee', '/requests'],
    ['manager', '/approvals'],
    ['manager', '/calendar'],
  ] as const) {
    test(`${path}: every control, Sign out included, is 40px at 1024px`, async ({ page }) => {
      await page.setViewportSize({ width: 1024, height: 768 });
      await signInAs(page, role);
      await open(page, path);
      await expectTouchTargets(page);
    });
  }
});

test.describe('cancelling a pending request (TASK-036)', () => {
  test('an employee cancels their own pending request on a phone, and it stays in their history', async ({
    page,
  }) => {
    await signInAs(page, 'employee');
    await open(page, '/requests');
    // A request of its own, so no other test's counts move: one day in June 2027, different per
    // project and per attempt. Posted from the app's own page (the proxy refuses cross-site writes).
    const { project, retry } = test.info();
    const day = (project.name === 'mobile-320' ? 14 : 7) + retry;
    const date = `2027-06-${String(day).padStart(2, '0')}`;
    const status = await page.evaluate(
      async ({ date, leaveTypeId }) =>
        (
          await fetch('/api/leave-requests', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              leaveTypeId,
              startDate: date,
              endDate: date,
              reason: 'e2e cancel',
            }),
          })
        ).status,
      { date, leaveTypeId: LEAVE_TYPE_IDS.unpaid },
    );
    expect(status).toBe(201);

    await open(page, '/requests?status=pending');
    const label = `Cancel request: Unpaid · ${day} Jun 2027`;
    await page.getByRole('button', { name: label }).tap();
    const dialog = page.getByRole('dialog', { name: 'Cancel this request?' });
    await expect(dialog).toBeVisible();
    await dialog.evaluate((element) =>
      Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
    );
    await expectNoAxeViolations(page);
    await expectTouchTargets(page);

    await dialog.getByRole('button', { name: 'Cancel request' }).tap();
    await expect(dialog).toBeHidden();
    // The result is said, and keyboard focus waits on it, not at the top of the page (#66).
    await expect(page.locator(':focus')).toContainText(
      `Request cancelled: Unpaid · ${day} Jun 2027`,
    );
    // Gone from Pending…
    await expect(page.getByRole('button', { name: label })).toHaveCount(0);
    // …kept under All, as Cancelled (never deleted).
    await open(page, '/requests');
    await expect(
      page
        .getByText(/^Cancelled on /)
        .filter({ visible: true })
        .first(),
    ).toBeVisible();
    await expectNoHorizontalScroll(page);
  });
});

test.describe('a request’s own page (TASK-041)', () => {
  test('an employee opens their leave from the calendar — grid on a tablet, day list on a phone — and cancels it there', async ({
    page,
  }) => {
    await signInAs(page, 'employee');
    await open(page, '/requests');
    // A request of its own, on a weekday in June 2027 that no other test uses, different per
    // project and per attempt (TASK-036 uses the 7th and the 14th).
    const { project, retry } = test.info();
    const day = (project.name === 'mobile-320' ? 28 : 21) + retry;
    const date = `2027-06-${String(day).padStart(2, '0')}`;
    const created = await page.evaluate(
      async ({ date, leaveTypeId }) => {
        const response = await fetch('/api/leave-requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            leaveTypeId,
            startDate: date,
            endDate: date,
            reason: 'e2e details',
          }),
        });
        return { status: response.status, body: await response.json() };
      },
      { date, leaveTypeId: LEAVE_TYPE_IDS.unpaid },
    );
    expect(created.status).toBe(201);
    const id: string = created.body.data.request.id;
    const phone = page.viewportSize()!;

    // A tablet: the grid entry itself is a link (24px or more, WCAG 2.5.8).
    await page.setViewportSize({ width: 1024, height: 768 });
    await open(page, '/calendar?month=2027-06');
    const entry = page.getByRole('table').getByRole('link', { name: /^Unpaid/ });
    await expectTouchTargets(page);
    await entry.click();
    await expect(page).toHaveURL(`/requests/${id}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Unpaid request' })).toBeVisible();

    // A phone: the day list's entry opens the same page.
    await page.setViewportSize(phone);
    await open(page, '/calendar?month=2027-06');
    await page
      .getByRole('listitem')
      .filter({ has: page.getByRole('heading', { name: new RegExp(`${day} June`) }) })
      .getByRole('link', { name: /^Unpaid/ })
      .tap();
    await expect(page).toHaveURL(`/requests/${id}`);
    await expectHydrated(page);
    await expectNoAxeViolations(page);
    await expectTouchTargets(page);
    await expectNoHorizontalScroll(page);

    const summary = `Unpaid · ${day} Jun 2027`;
    await page.getByRole('button', { name: `Cancel request: ${summary}` }).tap();
    const dialog = page.getByRole('dialog', { name: 'Cancel this request?' });
    await dialog.getByRole('button', { name: 'Cancel request' }).tap();
    await expect(dialog).toBeHidden();
    await expect(page.locator(':focus')).toContainText(`Request cancelled: ${summary}`);
    // The page now says so, with the cancellation in its history — and offers nothing more.
    await expect(page.getByText(/^Cancelled by you on /)).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: /^Cancelled/ })).toHaveCount(1);
    await expect(page.getByRole('button', { name: /^Cancel request/ })).toHaveCount(0);
  });

  test('someone else’s request is "not found" — the same as one that doesn’t exist', async ({
    page,
  }) => {
    await signInAs(page, 'employee');
    for (const id of [REQUEST_IDS.liamPendingVacation, '00000000-0000-4000-8000-0000000004ff']) {
      await open(page, `/requests/${id}`);
      await expect(
        page.getByRole('heading', { level: 1, name: 'Request not found' }),
      ).toBeVisible();
      await expect(page.getByText('Wedding anniversary')).toHaveCount(0);
    }
    await open(page, '/requests/not-a-uuid');
    await expect(page.getByRole('heading', { level: 1, name: 'Request not found' })).toBeVisible();
  });
});

test.describe('add approved leave to a calendar app (TASK-044)', () => {
  test('an employee downloads an approved request as an .ics file on a phone', async ({ page }) => {
    await signInAs(page, 'employee');
    await open(page, `/requests/${REQUEST_IDS.mayaApprovedSick}`);
    const link = page.getByRole('link', { name: /^Add to calendar: Sick leave, / });
    await expectTouchTargets(page);
    await expectNoAxeViolations(page);
    const [download] = await Promise.all([page.waitForEvent('download'), link.tap()]);
    expect(download.suggestedFilename()).toBe('leavetrack-sick-2026-10-06.ics');
    const text = await readFile((await download.path())!, 'utf8');
    expect(text).toMatch(/^BEGIN:VCALENDAR\r\n/);
    expect(text).toContain('DTSTART;VALUE=DATE:20261006\r\n');
    expect(text).toContain('DTEND;VALUE=DATE:20261008\r\n');
    expect(text).toContain('SUMMARY:Sick leave\r\n');
    expect(text).not.toContain('Flu');
  });

  test('someone else’s, or a pending request, is a 404 — and no link is offered for pending', async ({
    page,
  }) => {
    await signInAs(page, 'employee');
    await open(page, '/requests');
    for (const id of [REQUEST_IDS.liamPendingVacation, REQUEST_IDS.mayaPendingVacation]) {
      const response = await page.request.get(`/api/leave-requests/${id}/calendar`);
      expect(response.status()).toBe(404);
      expect((await response.json()).error.code).toBe('NOT_FOUND');
    }
    await open(page, `/requests/${REQUEST_IDS.mayaPendingVacation}`);
    await expect(page.getByRole('link', { name: /^Add to calendar/ })).toHaveCount(0);
  });
});

test.describe('add a whole calendar tab to a calendar app (TASK-050)', () => {
  test('a manager downloads the team tab as one .ics file on a phone', async ({ page }) => {
    await signInAs(page, 'manager');
    await open(page, '/calendar?view=team');
    const link = page.getByRole('link', {
      name: 'Add to calendar: your team’s approved leave, and yours, from today',
    });
    await expect(link).toHaveAttribute('href', '/api/calendar/export?view=team');
    await expectTouchTargets(page);
    await expectNoAxeViolations(page);
    const [download] = await Promise.all([page.waitForEvent('download'), link.tap()]);
    expect(download.suggestedFilename()).toBe('leavetrack-team-leave.ics');
    const text = await readFile((await download.path())!, 'utf8');
    expect(text).toMatch(/^BEGIN:VCALENDAR\r\n/);
    expect(text).toMatch(/END:VCALENDAR\r\n$/);
    expect(text).not.toMatch(/@example\.com/);
    // Only the fixed notes, never a reason or a decision note.
    for (const line of text.split('\r\n').filter((l) => l.startsWith('DESCRIPTION:'))) {
      expect(line).toMatch(
        /^DESCRIPTION:(Starts at midday\. )?(Ends at midday\. )?Approved in LeaveTrack\.$/,
      );
    }
  });

  test('an employee’s link is their own leave, whatever the address asks for', async ({ page }) => {
    await signInAs(page, 'employee');
    await open(page, '/calendar?view=team');
    await expect(
      page.getByRole('link', { name: 'Add to calendar: your approved leave, from today' }),
    ).toHaveAttribute('href', '/api/calendar/export');
    const response = await page.request.get('/api/calendar/export?view=team');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-disposition']).toBe(
      'attachment; filename="leavetrack-my-leave.ics"',
    );
  });
});

test.describe('crediting CTO (TASK-046)', () => {
  test('a manager credits a report on a phone, and the report sees the credit', async ({
    page,
  }) => {
    const reason = `Phone e2e cutover (${test.info().project.name}, try ${test.info().retry})`;
    // One credit per person per day: each phone project and retry credits its own day.
    const { project, retry } = test.info();
    const worked = addDays(todayISO(), -(10 + (project.name === 'mobile-320' ? 20 : 0) + retry));
    await signInAs(page, 'manager');
    await open(page, '/approvals');
    await page.getByRole('button', { name: 'Credit CTO' }).tap();
    const dialog = page.getByRole('dialog', { name: 'Credit CTO' });
    await expect(dialog).toBeVisible();
    await dialog.evaluate((element) =>
      Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
    );
    await expectNoAxeViolations(page);
    await expectTouchTargets(page);
    await dialog.getByLabel(/Who worked extra/).selectOption({ label: 'Maya Santos' });
    await dialog.getByLabel(/Day worked/).fill(worked);
    await dialog.getByLabel(/Days to credit/).fill('0.5');
    await dialog.getByLabel(/What was the extra work/).fill(reason);
    await dialog.getByRole('button', { name: 'Credit', exact: true }).tap();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByText(/^Credited 0\.5 days of CTO to Maya Santos, usable until /),
    ).toBeVisible();
    await expectNoHorizontalScroll(page);

    await page.context().clearCookies();
    await signInAs(page, 'employee');
    await open(page, '/balance');
    await expect(page.getByText(reason).filter({ visible: true })).toBeVisible();
  });

  test('an employee can’t credit CTO: no button, and the API refuses', async ({ page }) => {
    await signInAs(page, 'employee');
    await open(page, '/requests');
    const status = await page.evaluate(
      async () =>
        (
          await fetch('/api/cto-credits', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({}),
          })
        ).status,
    );
    expect(status).toBe(403);
  });
});

test.describe('claiming CTO (TASK-047)', () => {
  test('an employee claims on a phone, the manager approves it, and the credit appears', async ({
    page,
  }) => {
    const reason = `Claim e2e (${test.info().project.name}, try ${test.info().retry})`;
    await signInAs(page, 'employee');
    await open(page, '/balance');
    await page.getByRole('button', { name: 'Claim CTO' }).tap();
    const dialog = page.getByRole('dialog', { name: 'Claim CTO' });
    await expect(dialog).toBeVisible();
    await dialog.evaluate((element) =>
      Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
    );
    await expectNoAxeViolations(page);
    const { project, retry } = test.info();
    const claimed = addDays(todayISO(), -(15 + (project.name === 'mobile-320' ? 20 : 0) + retry));
    await dialog.getByLabel(/Day worked/).fill(claimed);
    await dialog.getByLabel(/Days to claim/).fill('0.5');
    await dialog.getByLabel(/What was the extra work/).fill(reason);
    await dialog.getByRole('button', { name: 'Send claim' }).tap();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(/^Claim sent: 0\.5 days for /)).toBeVisible();
    await expect(page.getByText(`“${reason}”`).filter({ visible: true })).toBeVisible();

    await page.context().clearCookies();
    await signInAs(page, 'manager');
    await open(page, '/approvals');
    const card = page.locator('article').filter({ hasText: reason });
    await expect(card.getByText('CTO claim')).toBeVisible();
    await expectTouchTargets(page);
    await expectNoHorizontalScroll(page);
    await card.getByRole('button', { name: 'Approve' }).tap();
    await expect(
      page.getByText(/^Approved Maya Santos’s CTO claim for .*: 0\.5 days credited\./),
    ).toBeVisible();

    await page.context().clearCookies();
    await signInAs(page, 'employee');
    await open(page, '/balance');
    // The claim says Credited, and its credit is in the credits list.
    await expect(
      page.getByRole('listitem').filter({ hasText: reason }).getByText('Credited'),
    ).toBeVisible();
    await expect(
      page.getByText(reason, { exact: true }).filter({ visible: true }).first(),
    ).toBeVisible();
  });
});

test.describe('spending CTO (TASK-048)', () => {
  test('an employee requests CTO on a phone, the manager approves it, and HR sees the record', async ({
    page,
  }) => {
    const { project, retry } = test.info();
    const day = addDays(todayISO(), 40 + (project.name === 'mobile-320' ? 10 : 0) + retry);
    const reason = `CTO e2e (${project.name}, try ${retry})`;
    await signInAs(page, 'employee');
    await open(page, '/requests/new');
    await page.getByLabel('Leave type').selectOption({ label: 'CTO' });
    await page.getByLabel('Start date').fill(day);
    await page.getByLabel('End date').fill(day);
    await page.getByLabel('Reason').fill(reason);
    await page.getByRole('button', { name: 'Submit request' }).tap();
    await expect(page.getByText('Request submitted')).toBeVisible();

    await page.context().clearCookies();
    await signInAs(page, 'manager');
    await open(page, '/approvals');
    const card = page.locator('article').filter({ hasText: reason });
    await card.getByRole('button', { name: 'Approve' }).tap();
    await expect(page.getByText(/^Approved Maya Santos’s CTO request/)).toBeVisible();

    // More CTO than earned is refused at submit — not just warned.
    await page.context().clearCookies();
    await signInAs(page, 'employee');
    await open(page, '/requests');
    const status = await page.evaluate(
      async ({ start, end, leaveTypeId }) =>
        (
          await fetch('/api/leave-requests', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              leaveTypeId,
              startDate: start,
              endDate: end,
              reason: 'Too much',
            }),
          })
        ).status,
      { start: addDays(day, 3), end: addDays(day, 40), leaveTypeId: LEAVE_TYPE_IDS.cto },
    );
    expect(status).toBe(400);

    await page.context().clearCookies();
    await signInAs(page, 'hr_admin');
    await open(page, '/audit/cto');
    await expect(page.getByRole('heading', { level: 1, name: 'Audit report' })).toBeVisible();
    await expect(page.getByText('Credited').filter({ visible: true }).first()).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectTouchTargets(page);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: /^Download CSV/ }).tap(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^leavetrack-cto_all_to_\d{4}-\d{2}-\d{2}\.csv$/);
    const text = await readFile((await download.path())!, 'utf8');
    expect(text).toMatch(/^\uFEFF"When \(PHT, UTC\+08:00\)"/);
  });
});

test.describe('audit report export (TASK-037)', () => {
  test('HR downloads the report as CSV on a phone: BOM, header, Philippine times', async ({
    page,
  }) => {
    await signInAs(page, 'hr_admin');
    await open(page, '/audit?from=2026-01-01');
    const link = page.getByRole('link', { name: /^Download CSV/ });
    await expectTouchTargets(page);
    await expectNoAxeViolations(page);

    const [download] = await Promise.all([page.waitForEvent('download'), link.tap()]);
    expect(download.suggestedFilename()).toMatch(
      /^leavetrack-audit_2026-01-01_to_\d{4}-\d{2}-\d{2}\.csv$/,
    );
    const bytes = await readFile((await download.path())!);
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const lines = bytes.subarray(3).toString('utf8').split('\r\n').filter(Boolean);
    expect(lines[0]).toMatch(/^"Occurred at \(PHT, UTC\+08:00\)","Action","By"/);
    expect(lines.length).toBeGreaterThan(10);
    expect(lines[1]).toMatch(/^"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00",/);
  });
});
