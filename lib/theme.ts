import 'server-only';
import { cookies } from 'next/headers';

/**
 * Light / dark / system theme (TASK-034). The choice lives in the `lt_theme` cookie and the root
 * layout renders it as `<html data-theme>`, so the first paint is already in the chosen theme
 * with no script (the CSP allows none inline, TASK-029). "system" follows the device through
 * `prefers-color-scheme` in app/globals.css. No cookie means "system".
 */

export const THEMES = ['light', 'dark', 'system'] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_COOKIE = 'lt_theme';

const THEME_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

/** Anything unknown or missing is "system" (AC4): a bad cookie never breaks a page. */
export function parseTheme(value: string | undefined): Theme {
  return THEMES.find((theme) => theme === value) ?? 'system';
}

export async function getTheme(): Promise<Theme> {
  return parseTheme((await cookies()).get(THEME_COOKIE)?.value);
}

/** Only the server reads it, so it can be httpOnly. A preference, not a secret. */
export function themeCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: THEME_MAX_AGE_SECONDS,
  };
}
