/**
 * A coarse browser family from a User-Agent, e.g. "Safari mobile" (TASK-032) — enough to see that
 * a bug is, say, iPhone-only (BR-05), and never the string itself, which narrows down a person.
 */
export function browserFamily(userAgent: string | null): string {
  const ua = userAgent ?? '';
  const name = /SamsungBrowser\//.test(ua)
    ? 'Samsung'
    : /Edg(?:A|iOS)?\//.test(ua)
      ? 'Edge'
      : /Firefox\/|FxiOS\//.test(ua)
        ? 'Firefox'
        : /Chrome\/|CriOS\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'other';
  return `${name} ${/Mobi|Android|iPhone|iPad/.test(ua) ? 'mobile' : 'desktop'}`;
}
