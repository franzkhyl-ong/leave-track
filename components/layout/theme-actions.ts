'use server';

import { cookies } from 'next/headers';
import { z } from 'zod';
import { THEME_COOKIE, THEMES, themeCookieOptions } from '@/lib/theme';

const themeInput = z.enum(THEMES);

/**
 * Saves the theme choice (TASK-034). Setting a cookie in a Server Action makes Next re-render the
 * page and its layouts in the same round trip, so `<html data-theme>` changes with no script.
 * "system" removes the cookie: no cookie means "follow the device". A bad value changes nothing.
 * No session needed — it only sets a preference on the caller's own browser. The proxy's
 * cross-site check covers /api/ only; Next's own Origin check for Server Actions covers this, and
 * the worst a forged post could do is change someone's theme.
 */
export async function setTheme(formData: FormData): Promise<void> {
  const parsed = themeInput.safeParse(formData.get('theme'));
  if (!parsed.success) return;
  const cookieStore = await cookies();
  if (parsed.data === 'system') {
    cookieStore.delete(THEME_COOKIE);
  } else {
    cookieStore.set(THEME_COOKIE, parsed.data, themeCookieOptions());
  }
}
