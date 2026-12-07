import { expect, test, type Page } from '@playwright/test';
import { E2E_OUTAGE_URL } from './config';
import {
  expectHydrated,
  expectNoAxeViolations,
  expectNoHorizontalScroll,
  open,
  signInAs,
  watchViolations,
} from './support';

/**
 * TASK-034 — the light / dark / match-my-device theme. The choice is the lt_theme cookie, and the
 * server renders it as <html data-theme>, so the first HTML is already in the chosen theme with no
 * script (AC3). The page sweep (pages.spec.ts) has no cookie, so it checks "match my device" on
 * every page in both device settings (AC6); these cases add the cookie. They only set cookies in
 * their own browser context, so they run in the read-only `pages` project.
 */

const MIDNIGHT = 'rgb(0, 15, 30)'; // #000F1E, the dark canvas
const BRAND_WHITE = 'rgb(250, 250, 250)'; // #FAFAFA, the light canvas

async function setThemeCookie(page: Page, value: string) {
  await page
    .context()
    .addCookies([
      { name: 'lt_theme', value, url: test.info().project.use.baseURL!, httpOnly: true },
    ]);
}

async function rendered(page: Page) {
  return page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    colorScheme: getComputedStyle(document.documentElement).colorScheme,
    canvas: getComputedStyle(document.body).backgroundColor,
  }));
}

async function themeCookie(page: Page) {
  return (await page.context().cookies()).find((cookie) => cookie.name === 'lt_theme');
}

test.describe('a saved theme wins over the device setting (AC3, AC5)', () => {
  for (const { cookie, device, canvas } of [
    { cookie: 'dark', device: 'light', canvas: MIDNIGHT },
    { cookie: 'light', device: 'dark', canvas: BRAND_WHITE },
  ] as const) {
    test(`${cookie} on a ${device} device — sign-in and home`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: device });
      await setThemeCookie(page, cookie);

      // No flash: the HTML the server sends already carries the theme — no script sets it.
      const response = await page.request.get('/login');
      const html = await response.text();
      expect(html).toMatch(new RegExp(`<html[^>]* data-theme="${cookie}"`));
      // Every script carries this response's CSP nonce — none was added to set the theme.
      const nonce = /'nonce-([^']+)'/.exec(
        response.headers()['content-security-policy'] ?? '',
      )?.[1];
      expect(nonce).toBeTruthy();
      const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map(([tag]) => tag);
      expect(scripts.length).toBeGreaterThan(0);
      // A plain string match: a base64 nonce can hold `+`, which a RegExp would misread.
      for (const tag of scripts) expect(tag).toContain(` nonce="${nonce}"`);

      const violations = await watchViolations(page);
      await page.goto('/login');
      await expect(page.locator('main h1')).toBeVisible();
      expect(await rendered(page)).toEqual({ theme: cookie, colorScheme: cookie, canvas });

      await signInAs(page, 'employee');
      await open(page, '/dashboard');
      await expectHydrated(page);
      expect(await rendered(page)).toEqual({ theme: cookie, colorScheme: cookie, canvas });
      await expectNoAxeViolations(page);
      expect(await violations()).toEqual([]);
    });
  }

  test('not-found and the outage page follow it too (AC5)', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await setThemeCookie(page, 'dark');
    await page.goto('/no-such-page');
    await expect(page.locator('main h1')).toBeVisible();
    expect(await rendered(page)).toEqual({ theme: 'dark', colorScheme: 'dark', canvas: MIDNIGHT });

    // The outage page lives on the server whose database is down; it needs a session cookie so
    // the proxy asks the database (as in pages.spec.ts).
    await page.context().addCookies([
      { name: 'lt_session', value: 'a'.repeat(43), url: E2E_OUTAGE_URL, httpOnly: true },
      { name: 'lt_theme', value: 'dark', url: E2E_OUTAGE_URL, httpOnly: true },
    ]);
    await page.goto(`${E2E_OUTAGE_URL}/dashboard`);
    await expect(page.locator('main h1')).toHaveText(/temporarily unavailable/i);
    expect(await rendered(page)).toEqual({ theme: 'dark', colorScheme: 'dark', canvas: MIDNIGHT });
    await expectNoAxeViolations(page);
  });

  test('an unknown cookie value follows the device (AC4)', async ({ page }) => {
    await setThemeCookie(page, 'neon');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/login');
    expect(await rendered(page)).toEqual({
      theme: 'system',
      colorScheme: 'dark',
      canvas: MIDNIGHT,
    });
    await page.emulateMedia({ colorScheme: 'light' });
    expect(await rendered(page)).toEqual({
      theme: 'system',
      colorScheme: 'light',
      canvas: BRAND_WHITE,
    });
  });
});

test('desktop: the sidebar toggle saves the choice for a year and survives a reload (AC2, AC3)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: 'light' });
  const violations = await watchViolations(page);
  await signInAs(page, 'employee');
  await open(page, '/dashboard');
  await expectHydrated(page);

  const toggle = page.getByRole('complementary').getByRole('group', { name: 'Theme' });
  await expect(toggle.getByRole('button', { name: 'Match my device' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await toggle.getByRole('button', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(toggle.getByRole('button', { name: 'Dark' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(await rendered(page)).toEqual({ theme: 'dark', colorScheme: 'dark', canvas: MIDNIGHT });
  const cookie = await themeCookie(page);
  expect(cookie).toMatchObject({ value: 'dark', httpOnly: true, sameSite: 'Lax', path: '/' });
  // About a year (the browser stores an absolute expiry).
  expect(cookie!.expires - Date.now() / 1000).toBeGreaterThan(364 * 24 * 3600);

  await page.reload();
  await expect(page.locator('main h1')).toBeVisible();
  expect((await rendered(page)).theme).toBe('dark');

  await toggle.getByRole('button', { name: 'Match my device' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'system');
  expect(await themeCookie(page)).toBeUndefined();
  expect((await rendered(page)).canvas).toBe(BRAND_WHITE);
  expect(await violations()).toEqual([]);
});

for (const width of [375, 320]) {
  test(`phone ${width}px: the menu drawer has labelled 40px choices (AC2)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await page.emulateMedia({ colorScheme: 'light' });
    await signInAs(page, 'employee');
    await open(page, '/dashboard');
    await expectHydrated(page);

    await page.getByRole('button', { name: 'Open navigation' }).click();
    const drawer = page.getByRole('dialog', { name: 'Navigation' });
    const toggle = drawer.getByRole('group', { name: 'Theme' });
    const buttons = toggle.getByRole('button');
    await expect(buttons).toHaveText(['Light', 'Dark', 'Device']);
    for (const button of await buttons.all()) {
      const box = (await button.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(40);
    }
    await drawer.evaluate((element) =>
      Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
    );
    await expectNoAxeViolations(page);
    await expectNoHorizontalScroll(page);

    await toggle.getByRole('button', { name: 'Dark' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect((await rendered(page)).canvas).toBe(MIDNIGHT);
  });
}
