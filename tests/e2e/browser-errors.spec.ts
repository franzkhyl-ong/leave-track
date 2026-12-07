import { expect, test, type Page, type Request } from '@playwright/test';
import { REQUEST_IDS } from '@/lib/mock/fixtures';
import { PAGE_WEIGHT_BUDGET } from './config';
import { signInAs } from './support';

/**
 * TASK-032 — browser errors (backlog #52). An error nothing caught, or a promise nobody awaited,
 * is sent to our own /api/client-errors — on a phone, from the sign-in page, without the query
 * string, the fragment or anything typed into the page (AC3), and without a CSP violation: the
 * CSP keeps connect-src 'self' (AC2). What the server then sends to Sentry, scrubbed, is
 * tests/monitoring.test.ts. And no page grows past its script budget (AC2).
 */

const isReport = (request: Request) =>
  request.method() === 'POST' && new URL(request.url()).pathname === '/api/client-errors';

/**
 * The reports the page sends, as received. A beacon's body isn't on Playwright's request object,
 * but an intercepted request has it.
 */
async function captureReports(page: Page): Promise<Record<string, unknown>[]> {
  const bodies: Record<string, unknown>[] = [];
  await page.route('**/api/client-errors', async (route) => {
    bodies.push(JSON.parse(route.request().postDataBuffer()?.toString() ?? 'null'));
    await route.continue();
  });
  return bodies;
}

/** Records CSP violations from before the page's own scripts run. */
async function watchCsp(page: Page) {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __csp: string[] }).__csp = seen;
    document.addEventListener('securitypolicyviolation', (event) =>
      seen.push(`${event.violatedDirective} ${event.blockedURI}`),
    );
  });
}

/** Script bytes the page loaded, compressed as sent (TASK-032 AC2). */
async function scriptBytes(page: Page): Promise<number> {
  return page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .filter((entry) => (entry as PerformanceResourceTiming).initiatorType === 'script')
      .reduce((sum, entry) => sum + (entry as PerformanceResourceTiming).encodedBodySize, 0),
  );
}

test.describe('browser errors reach our endpoint (TASK-032)', () => {
  test('an uncaught error on the sign-in page is reported once — path only, nothing typed (AC1, AC3)', async ({
    page,
  }) => {
    await watchCsp(page);
    const reports = await captureReports(page);
    await page.goto('/login?email=secret%40example.com#private');
    await page.getByLabel('Work email').fill('typed.secret@example.com');

    const answered = page.waitForResponse((response) => isReport(response.request()));
    page.on('pageerror', () => undefined); // expected: we throw it on purpose
    await page.evaluate(() => {
      setTimeout(() => {
        throw new TypeError('e2e: a button handler failed');
      });
    });

    const response = await answered;
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: {} });
    expect(reports).toHaveLength(1);
    const [body] = reports;
    expect(body).toMatchObject({
      kind: 'uncaught',
      type: 'TypeError',
      message: 'e2e: a button handler failed',
      path: '/login',
    });
    expect(JSON.stringify(body)).not.toMatch(/secret|private|typed/);
    await page.waitForTimeout(300); // nothing else follows
    expect(reports).toHaveLength(1);
    expect(await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)).toEqual([]);
  });

  test('a rejected promise nobody awaited is reported as a rejection, signed in', async ({
    page,
  }) => {
    await signInAs(page, 'employee');
    const reports = await captureReports(page);
    await page.goto('/dashboard');
    const answered = page.waitForResponse((response) => isReport(response.request()));
    await page.evaluate(() => {
      void Promise.reject(new Error('e2e: nobody awaited this'));
    });
    expect((await answered).status()).toBe(200);
    expect(reports[0]).toMatchObject({
      kind: 'rejection',
      message: 'e2e: nobody awaited this',
      path: '/dashboard',
    });
  });
});

test.describe('page weight (TASK-032 AC2)', () => {
  for (const path of ['/login', '/dashboard', '/calendar', '/requests/[id]'] as const) {
    test(`${path} stays within its script budget`, async ({ page }) => {
      if (path === '/dashboard' || path === '/requests/[id]') await signInAs(page, 'employee');
      if (path === '/calendar') await signInAs(page, 'manager');
      // Your own pending request: the page with the most script (Cancel and its dialog).
      await page.goto(
        path === '/requests/[id]' ? `/requests/${REQUEST_IDS.mayaPendingVacation}` : path,
      );
      await page.waitForLoadState('networkidle');
      const bytes = await scriptBytes(page);
      expect(bytes).toBeLessThanOrEqual(PAGE_WEIGHT_BUDGET[path]);
    });
  }
});
