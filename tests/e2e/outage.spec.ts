import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { E2E_OUTAGE_URL } from './config';

/**
 * TASK-030 — a database that can't be reached (a paused Supabase project), against a second
 * server from the same build whose DATABASE_URL points at a closed port (playwright.config.ts).
 * AC1: API calls answer 503 SERVICE_UNAVAILABLE, not 500 (#18).
 * AC2: pages say "LeaveTrack is temporarily unavailable" within a few seconds (#30).
 */

test.use({ baseURL: E2E_OUTAGE_URL });

/** A session cookie of the right shape: the proxy has to ask the database about it. */
async function withSessionCookie(page: Page) {
  await page
    .context()
    .addCookies([
      { name: 'lt_session', value: 'a'.repeat(43), url: E2E_OUTAGE_URL, httpOnly: true },
    ]);
}

test.describe('a database outage (TASK-030)', () => {
  test('a page says LeaveTrack is temporarily unavailable, fast, keeping its address (AC2)', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const seen: string[] = [];
      (window as unknown as { __csp: string[] }).__csp = seen;
      document.addEventListener('securitypolicyviolation', (event) =>
        seen.push(event.violatedDirective),
      );
    });
    await withSessionCookie(page);

    const started = Date.now();
    const response = await page.goto('/requests?status=pending');
    const heading = page.getByRole('heading', {
      level: 1,
      name: 'LeaveTrack is temporarily unavailable',
    });
    await expect(heading).toBeVisible();
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(page.url()).toMatch(/\/requests\?status=pending$/);
    expect(response!.headers()['retry-after']).toBe('30');
    expect(response!.headers()['content-security-policy']).toMatch(/'nonce-/);

    // Usable on a phone: a 40px Try again, no axe violations, no CSP violation.
    const retry = page.getByRole('button', { name: 'Try again' });
    const box = (await retry.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(40);
    expect(box.height).toBeGreaterThanOrEqual(40);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
    expect(await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)).toEqual([]);

    // Try again reloads the same address — still down, still explained.
    await page.evaluate(() => ((window as unknown as { __before: boolean }).__before = true));
    const reloaded = page.waitForEvent('load');
    await retry.tap();
    await reloaded;
    expect(
      await page.evaluate(() => (window as unknown as { __before?: boolean }).__before),
    ).toBeUndefined();
    await expect(heading).toBeVisible();
    expect(page.url()).toMatch(/\/requests\?status=pending$/);
  });

  test('an API call answers 503 SERVICE_UNAVAILABLE with Retry-After, not 500 (AC1)', async ({
    page,
  }) => {
    await withSessionCookie(page);
    for (const path of ['/api/leave-requests', '/api/health']) {
      const response = await page.request.get(path);
      expect(response.status(), path).toBe(503);
      expect((await response.json()).error.code).toBe('SERVICE_UNAVAILABLE');
    }
    const response = await page.request.get('/api/leave-requests');
    expect(response.headers()['retry-after']).toBe('30');
    expect((await response.json()).error.message).toBe(
      'LeaveTrack is temporarily unavailable. Try again in a moment.',
    );
  });

  test('sign-in still renders; /unavailable on its own is never shown', async ({ page }) => {
    await page.goto('/login');
    await expect(page.locator('main h1')).toBeVisible();
    await page.goto('/unavailable');
    await expect(page).toHaveURL(/\/login/); // sent home → no session → sign in
  });
});
