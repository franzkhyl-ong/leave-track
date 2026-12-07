// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The theme cookie and the Server Action that sets it (TASK-034). */

vi.mock('server-only', () => ({}));

const jar = vi.hoisted(() => ({
  values: {} as Record<string, string>,
  set: vi.fn(),
  delete: vi.fn(),
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (name in jar.values ? { name, value: jar.values[name] } : undefined),
    set: jar.set,
    delete: jar.delete,
  }),
}));

const { getTheme, parseTheme, themeCookieOptions, THEME_COOKIE } = await import('@/lib/theme');
const { setTheme } = await import('@/components/layout/theme-actions');

function form(theme: string | null) {
  const data = new FormData();
  if (theme !== null) data.set('theme', theme);
  return data;
}

beforeEach(() => {
  jar.values = {};
  jar.set.mockReset();
  jar.delete.mockReset();
});

describe('parseTheme', () => {
  it.each(['light', 'dark', 'system'])('keeps %s', (theme) => {
    expect(parseTheme(theme)).toBe(theme);
  });

  it.each([undefined, '', 'DARK', 'blue', 'dark; path=/', 'system ', '__proto__'])(
    'treats %j as system (AC4)',
    (value) => {
      expect(parseTheme(value)).toBe('system');
    },
  );
});

describe('getTheme', () => {
  it('reads the lt_theme cookie', async () => {
    jar.values[THEME_COOKIE] = 'dark';
    expect(await getTheme()).toBe('dark');
  });

  it('is system with no cookie or a bad one', async () => {
    expect(await getTheme()).toBe('system');
    jar.values[THEME_COOKIE] = 'neon';
    expect(await getTheme()).toBe('system');
  });
});

describe('setTheme (Server Action)', () => {
  it.each(['light', 'dark'])(
    'remembers %s for a year in an httpOnly cookie (AC3)',
    async (theme) => {
      await setTheme(form(theme));
      expect(jar.set).toHaveBeenCalledWith(THEME_COOKIE, theme, {
        httpOnly: true,
        sameSite: 'lax',
        secure: false,
        path: '/',
        maxAge: 31_536_000,
      });
      expect(jar.delete).not.toHaveBeenCalled();
    },
  );

  it('removes the cookie for "match my device" — no cookie means system (AC4)', async () => {
    await setTheme(form('system'));
    expect(jar.delete).toHaveBeenCalledWith(THEME_COOKIE);
    expect(jar.set).not.toHaveBeenCalled();
  });

  it.each([null, '', 'blue', 'Dark'])('changes nothing for %j', async (theme) => {
    await expect(setTheme(form(theme))).resolves.toBeUndefined();
    expect(jar.set).not.toHaveBeenCalled();
    expect(jar.delete).not.toHaveBeenCalled();
  });

  it('marks the cookie Secure in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(themeCookieOptions().secure).toBe(true);
    vi.unstubAllEnvs();
  });
});
