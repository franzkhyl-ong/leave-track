// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The colour tokens in app/globals.css (TASK-034): the dark theme is written twice — once for
 * data-theme="dark", once for "system" on a dark device — so the two must never drift, and
 * every text and UI pair must keep WCAG 2.2 AA contrast. A colour change that breaks either
 * fails here, without a browser.
 */

const CSS = readFileSync(fileURLToPath(new URL('../app/globals.css', import.meta.url)), 'utf8');

/** The `--color-*` declarations directly inside the block that starts at `opener`. */
function colorVars(opener: string): Map<string, string> {
  const start = CSS.indexOf(opener);
  if (start < 0) throw new Error(`No block starting with ${opener}`);
  let depth = 0;
  let end = start;
  for (let i = CSS.indexOf('{', start); i < CSS.length; i++) {
    if (CSS[i] === '{') depth++;
    if (CSS[i] === '}' && --depth === 0) {
      end = i;
      break;
    }
  }
  const body = CSS.slice(start, end);
  const vars = new Map<string, string>();
  for (const [, name, value] of body.matchAll(/(--color-[a-z-]+):\s*([^;]+);/g)) {
    if (name && value) vars.set(name, value.trim());
  }
  return vars;
}

const LIGHT = colorVars('@theme {');
const DARK = colorVars(":root[data-theme='dark'] {");
const SYSTEM_DARK = colorVars(":root[data-theme='system'] {");

/** sRGB 0–1 from `#rrggbb` or `hsl(h s% l%)` (alpha, if any, ignored). */
function rgb(value: string): [number, number, number] {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex?.[1]) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  const hsl = /^hsl\(([\d.]+) ([\d.]+)% ([\d.]+)%/.exec(value);
  if (!hsl) throw new Error(`Can't read colour ${value}`);
  const [h, s, l] = [Number(hsl[1]), Number(hsl[2]) / 100, Number(hsl[3]) / 100];
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [f(0), f(8), f(4)];
}

function luminance(value: string) {
  const [r, g, b] = rgb(value).map((c) =>
    c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** [foreground, background, minimum]: text 4.5:1, UI parts 3:1 (knowledge/design-system.md). */
const PAIRS: [string, string, number][] = [
  ['fg', 'surface', 4.5],
  ['fg', 'canvas', 4.5],
  ['fg', 'surface-muted', 4.5],
  ['fg-muted', 'surface', 4.5],
  ['fg-muted', 'canvas', 4.5],
  ['fg-muted', 'surface-muted', 4.5],
  ['primary', 'surface', 4.5],
  ['primary', 'canvas', 4.5],
  ['primary', 'primary-subtle', 4.5],
  ['primary-fg', 'primary', 4.5],
  ['primary-fg', 'primary-hover', 4.5],
  ['action-fg', 'action', 4.5],
  ['action-fg', 'action-hover', 4.5],
  ['info', 'info-subtle', 4.5],
  // Status colours are also text straight on cards and the page (form errors, balance notes).
  ['info', 'surface', 4.5],
  ['info', 'canvas', 4.5],
  ['pending', 'surface', 4.5],
  ['pending', 'canvas', 4.5],
  ['approved', 'surface', 4.5],
  ['approved', 'canvas', 4.5],
  ['rejected', 'surface', 4.5],
  ['rejected', 'canvas', 4.5],
  ['primary-hover', 'surface', 4.5],
  ['primary-hover', 'canvas', 4.5],
  ['fg-muted', 'primary-subtle', 4.5],
  ['pending', 'pending-subtle', 4.5],
  ['approved', 'approved-subtle', 4.5],
  ['rejected', 'rejected-subtle', 4.5],
  ['danger-fg', 'danger', 4.5],
  ['danger-fg', 'danger-hover', 4.5],
  ['border-strong', 'surface', 3],
  ['ring', 'surface', 3],
  ['ring', 'canvas', 3],
  ['type-vacation', 'surface', 3],
  ['type-sick', 'surface', 3],
  ['type-unpaid', 'surface', 3],
  ['type-cto', 'surface', 3],
];

function token(theme: Map<string, string>, name: string) {
  const value = theme.get(`--color-${name}`) ?? LIGHT.get(`--color-${name}`);
  if (!value) throw new Error(`No token ${name}`);
  return value;
}

describe('colour tokens (app/globals.css)', () => {
  it('writes the dark theme identically for data-theme="dark" and for "system" on a dark device', () => {
    expect(DARK.size).toBeGreaterThan(0);
    expect(Object.fromEntries(SYSTEM_DARK)).toEqual(Object.fromEntries(DARK));
  });

  it('gives every light colour a dark value', () => {
    expect([...DARK.keys()].sort()).toEqual([...LIGHT.keys()].sort());
  });

  it('has the action, brand and company colours of option B', () => {
    expect(LIGHT.get('--color-action')).toBe('#00a0ea');
    expect(LIGHT.get('--color-action-fg')).toBe('#000f1e');
    expect(LIGHT.get('--color-brand')).toBe('#00a0ea');
    expect(LIGHT.get('--color-canvas')).toBe('#fafafa');
    expect(DARK.get('--color-canvas')).toBe('#000f1e');
    expect(DARK.get('--color-primary')).toBe('#00b4f5');
  });

  for (const [themeName, theme] of [
    ['light', LIGHT],
    ['dark', DARK],
  ] as const) {
    it.each(PAIRS)(`${themeName}: %s on %s is at least %s:1`, (fg, bg, minimum) => {
      expect(contrast(token(theme, fg), token(theme, bg))).toBeGreaterThanOrEqual(minimum);
    });
  }
});

/** Every .tsx under app/ and components/, as text. */
function sources(): { file: string; text: string }[] {
  const root = fileURLToPath(new URL('..', import.meta.url));
  return ['app', 'components'].flatMap((dir) =>
    readdirSync(`${root}${dir}`, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.tsx'))
      .map((file) => ({
        file: `${dir}/${file}`,
        text: readFileSync(`${root}${dir}/${file}`, 'utf8'),
      })),
  );
}

describe('the blue rules (knowledge/design-system.md)', () => {
  const files = sources();

  it('reads the components it checks', () => {
    expect(files.length).toBeGreaterThan(20);
    expect(files.some(({ text }) => text.includes('bg-action'))).toBe(true);
  });

  it('never uses the logo blue as text — it is 2.9:1 on white', () => {
    expect(
      files
        .filter(({ text }) => /(?<![\w-])text-brand(?![\w-])/.test(text))
        .map(({ file }) => file),
    ).toEqual([]);
  });

  it('puts midnight text on every filled logo-blue control, never white', () => {
    const offenders = files.flatMap(({ file, text }) =>
      [...text.matchAll(/['"`][^'"`]*(?<![\w-])bg-action(?![\w-])[^'"`]*['"`]/g)]
        .map(([classes]) => classes)
        .filter(
          (classes) =>
            !/(?<![\w-])text-action-fg(?![\w-])/.test(classes) ||
            /(?<![\w-])text-primary-fg(?![\w-])/.test(classes),
        )
        .map((classes) => `${file}: ${classes}`),
    );
    expect(offenders).toEqual([]);
  });
});
