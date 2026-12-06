// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Sentry reporter (TASK-023, AC1): what an event may contain, where it goes, and that
 * reporting never throws or sends anything without a DSN. fetch is a spy; lib/env caches, so
 * each case re-imports the module after stubbing env.
 */

const DSN = 'https://abc123publickey@o4501.ingest.us.sentry.io/4507000000000001';
const ENVELOPE_URL = 'https://o4501.ingest.us.sentry.io/api/4507000000000001/envelope/';

const fetchSpy = vi.fn();

async function load(env: Record<string, string> = {}) {
  vi.stubEnv('SENTRY_DSN', '');
  vi.stubEnv('VERCEL_GIT_COMMIT_SHA', '');
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  vi.resetModules();
  return import('@/lib/monitoring/sentry');
}

/** The envelope fetch was sent: [header, item header, payload]. */
function sent(call = 0) {
  const [url, init] = fetchSpy.mock.calls[call] as [string, RequestInit];
  const [header, item, payload] = (init.body as string)
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
  return { url, init, header, item, payload, raw: init.body as string };
}

beforeEach(() => {
  fetchSpy.mockReset().mockResolvedValue({ ok: true, status: 200 });
  vi.stubGlobal('fetch', fetchSpy);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('parseDsn', () => {
  it('turns a DSN into its envelope URL, keeping a path prefix', async () => {
    const { parseDsn } = await load();
    expect(parseDsn(DSN)).toEqual({ dsn: DSN, envelopeUrl: ENVELOPE_URL });
    expect(parseDsn('https://key@sentry.example.com/prefix/42')?.envelopeUrl).toBe(
      'https://sentry.example.com/prefix/api/42/envelope/',
    );
  });

  it.each([
    ['nothing', undefined],
    ['an empty string', ''],
    ['not a URL', 'sentry please'],
    ['no public key', 'https://o4501.ingest.us.sentry.io/4507'],
    ['no project id', 'https://key@o4501.ingest.us.sentry.io/'],
    ['a non-numeric project', 'https://key@o4501.ingest.us.sentry.io/leave-track'],
    ['another scheme', 'ftp://key@o4501.ingest.us.sentry.io/4507'],
  ])('refuses %s', async (_, value) => {
    const { parseDsn } = await load();
    expect(parseDsn(value)).toBeNull();
  });
});

describe('scrub (AC1: no cookies, tokens or email addresses)', () => {
  it.each([
    ['an email', 'duplicate key: Key (email)=(maya.santos@example.com)', 'Key (email)=([email])'],
    ['a plus-address', 'yourname+maya@gmail.com', '[email]'],
    ['a bearer token', 'Authorization: Bearer abc.def-123', 'Bearer [token]'],
    ['a JWT', 'jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.sig-nature', 'jwt [token]'],
    ['a session cookie', 'cookie: lt_session=AbC_dEf-123; other=1', 'lt_session=[token]'],
    ['a long hex token', `token ${'a1'.repeat(32)}`, 'token [token]'],
    ['a long base64url token', `id ${'Zx_9-'.repeat(10)}`, 'id [token]'],
    ['an accented email', 'no user josé.álvarez@exämple.com', 'no user [email]'],
    ['a punycode domain', 'sent to u@e.xn--p1ai today', 'sent to [email] today'],
    ['a URL-encoded email', '/api/x?to=maya.santos%40example.com', '/api/x?to=[email]'],
    ['basic credentials', 'Authorization: Basic dXNlcjpwYXNz', 'Basic [token]'],
    ['standard base64 with + / =', 'key Zm9vYmFyMTIz+YmF6cXV4/cXV1eDEyMzQ1Njc4OQ==', 'key [token]'],
    ['a Supabase key', 'used sb_secret_AbCdEf123', 'used [token]'],
    ['a password in JSON', '{"password": "hunter2"}', '"password": "[token]"'],
    ['a short code', 'otp=123456 rejected', 'otp=[token] rejected'],
    ['a Postgres URL without a password', 'at postgres://db.internal:5432/postgres', 'at [db-url]'],
    [
      'a database URL with a password',
      'connect postgresql://leavetrack_app.ref:s3cret@pooler.supabase.com:6543/postgres failed',
      'connect [db-url] failed',
    ],
  ])('removes %s', async (_, input, expected) => {
    const { scrub } = await load();
    const output = scrub(input);
    expect(output).toContain(expected);
    expect(output).not.toMatch(
      /maya|gmail|abc\.def|eyJ|AbC_dEf|s3cret|a1a1a1|josé|p1ai|dXNlcjpw|Zm9vYmFy|hunter2|123456|db\.internal/,
    );
  });

  it('stays fast on huge input, by cutting it first (no slow regexes)', async () => {
    const { scrub } = await load();
    for (const huge of [
      'a'.repeat(1_000_000),
      `/api/${'a.'.repeat(500_000)}`,
      '%'.repeat(1_000_000),
    ]) {
      const started = performance.now();
      const output = scrub(huge);
      expect(performance.now() - started).toBeLessThan(100);
      expect(output.length).toBeLessThanOrEqual(4000);
    }
  });

  it('keeps ordinary text, UUIDs and file paths readable', async () => {
    const { scrub } = await load();
    const text =
      'relation "leave_balances" does not exist at /var/task/.next/server/app/page.js:12 for 0b5c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3';
    expect(scrub(text)).toBe(text);
  });
});

describe('captureError', () => {
  it('sends nothing without a DSN', async () => {
    const { captureError, isMonitoringOn } = await load();
    await captureError(new Error('boom'), { source: 'route' });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(isMonitoringOn()).toBe(false);
  });

  it('sends nothing, and keeps the app up, with a mistyped DSN', async () => {
    const { captureError, isMonitoringOn } = await load({ SENTRY_DSN: 'htps:/oops' });
    await captureError(new Error('boom'), { source: 'route' });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(isMonitoringOn()).toBe(false);
  });

  it('sends one scrubbed event to the envelope URL — and nothing about the request or user', async () => {
    const { captureError, isMonitoringOn } = await load({
      SENTRY_DSN: DSN,
      APP_ENV: 'production',
      VERCEL_GIT_COMMIT_SHA: '4af3cba0123456789',
    });
    expect(isMonitoringOn()).toBe(true);
    const error = new Error(
      'No user maya.santos@example.com (token eyJhbGciOiJIUzI1NiJ9.eyJ4IjoxfQ.c2ln)',
    );
    await captureError(error, {
      source: 'route',
      path: '/api/leave-requests?email=liam.chen@example.com#x',
      method: 'POST',
    });

    expect(fetchSpy).toHaveBeenCalledOnce();
    const { url, init, header, item, payload, raw } = sent();
    expect(url).toBe(ENVELOPE_URL);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'Content-Type': 'application/x-sentry-envelope' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(header.dsn).toBe(DSN);
    expect(item).toEqual({ type: 'event' });

    expect(payload).toMatchObject({
      platform: 'node',
      level: 'error',
      environment: 'production',
      release: '4af3cba',
      transaction: '/api/leave-requests',
      tags: { source: 'route', method: 'POST', path: '/api/leave-requests' },
    });
    const [exception] = payload.exception.values;
    expect(exception.type).toBe('Error');
    expect(exception.value).toBe('No user [email] (token [token])');
    expect(exception.stacktrace.frames.length).toBeGreaterThan(0);
    expect(exception.stacktrace.frames.at(-1)).toMatchObject({ in_app: true });

    // Only the fields we build — never a request, user, headers, cookies or IP.
    expect(Object.keys(payload).sort()).toEqual(
      [
        'environment',
        'event_id',
        'exception',
        'level',
        'logger',
        'platform',
        'release',
        'tags',
        'timestamp',
        'transaction',
      ].sort(),
    );
    expect(raw).not.toMatch(/maya|liam|eyJhbGci|cookie|lt_session/i);
  });

  it('scrubs stack frames too — file paths and function names can carry data', async () => {
    const { captureError } = await load({ SENTRY_DSN: DSN });
    const error = new Error('boom');
    error.stack = [
      'Error: boom',
      '    at load_maya.santos@example.com (/var/task/.next/server/app/page.js:12:5)',
      `    at /tmp/upload-${'Ab_9-'.repeat(10)}/x.js:3:1`,
    ].join('\n');
    await captureError(error, { source: 'route' });
    const { payload, raw } = sent();
    const frames = payload.exception.values[0].stacktrace.frames;
    expect(frames).toHaveLength(2);
    expect(frames[1]).toMatchObject({ function: '[email]', lineno: 12, colno: 5 });
    expect(frames[0].filename).toBe('/tmp/[token]/x.js');
    expect(raw).not.toMatch(/maya|Ab_9-Ab_9/);
  });

  it('names a Postgres error by kind, not by its build-shortened class name', async () => {
    const { captureError } = await load({ SENTRY_DSN: DSN });
    class r4 extends Error {}
    const error = Object.assign(new r4('permission denied for table sessions'), {
      name: 'r4',
      severity: 'ERROR',
      code: '42501',
    });
    await captureError(error, { source: 'render' });
    const { payload } = sent();
    expect(payload.exception.values[0].type).toBe('PostgresError');
    expect(payload.tags.sqlState).toBe('42501');
  });

  it('tags a React digest and reports a thrown non-Error', async () => {
    const { captureError } = await load({ SENTRY_DSN: DSN });
    await captureError(Object.assign(new Error('render failed'), { digest: '12345' }), {
      source: 'render',
    });
    await captureError('a string was thrown', { source: 'action' });
    expect(sent(0).payload.tags.digest).toBe('12345');
    expect(sent(1).payload.exception.values[0]).toEqual({
      type: 'string',
      value: 'a string was thrown',
    });
  });

  it('never throws when Sentry is down, slow or refuses — and never logs the DSN', async () => {
    const warn = vi.fn();
    vi.doMock('@/lib/logger', () => ({ logger: { child: () => ({ warn }) } }));
    try {
      const { captureError } = await load({ SENTRY_DSN: DSN });
      fetchSpy
        .mockRejectedValueOnce(new TypeError(`fetch failed for ${DSN}`))
        .mockRejectedValueOnce(new DOMException('The operation timed out.', 'TimeoutError'))
        .mockResolvedValueOnce({ ok: false, status: 429 });
      for (const message of ['a', 'b', 'c']) {
        await expect(
          captureError(new Error(message), { source: 'route' }),
        ).resolves.toBeUndefined();
      }
      expect(warn).toHaveBeenCalledTimes(3);
      expect(JSON.stringify(warn.mock.calls)).not.toContain('abc123publickey');
      expect(warn.mock.calls[1]![0]).toMatchObject({ reason: 'TimeoutError' });
    } finally {
      vi.doUnmock('@/lib/logger');
    }
  });
});

describe('limits — an outage can’t spend the quota or slow requests', () => {
  it('sends the same error once per 30s, whatever path reported it', async () => {
    const { captureError } = await load({ SENTRY_DSN: DSN });
    for (let i = 0; i < 5; i++) {
      await captureError(new Error('connection terminated'), {
        source: 'proxy',
        path: `/api/x${i}`,
      });
    }
    await captureError(new Error('something else'), { source: 'proxy' });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('sends a database outage once per 5 minutes, wherever it was seen, as one Sentry issue', async () => {
    vi.useFakeTimers({ now: 0, toFake: ['Date'] });
    try {
      const { captureError } = await load({ SENTRY_DSN: DSN });
      const { DatabaseUnavailableError } = await import('@/lib/db/availability');
      const pooler = Object.assign(
        new Error('(ENOTFOUND) tenant/user leavetrack_app.testprojectref not found'),
        { name: 'uH', code: 'XX000', severity_local: 'FATAL' },
      );
      const sources = ['proxy', 'route', 'page-load', 'render'];
      for (let i = 0; i < 40; i++) {
        const error = i % 2 ? new DatabaseUnavailableError(pooler) : new DatabaseUnavailableError();
        await captureError(error, { source: sources[i % 4]!, path: `/x${i}` });
      }
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const { payload, raw } = sent();
      expect(payload.fingerprint).toEqual(['database-unavailable']);
      expect(payload.tags.outage).toBe('database');
      // A known-down failure has no driver error; the first report here was one.
      expect(payload.exception.values[0].type).toBe('DatabaseUnavailableError');

      await captureError(new Error('something else'), { source: 'route' });
      expect(fetchSpy).toHaveBeenCalledTimes(2); // other errors aren't held back

      vi.setSystemTime(5 * 60_000);
      await captureError(new DatabaseUnavailableError(pooler), { source: 'proxy' });
      expect(fetchSpy).toHaveBeenCalledTimes(3);
      // The driver's error, named by kind, without the role or the project.
      const third = sent(2);
      expect(third.payload.exception.values[0]).toMatchObject({
        type: 'PostgresError',
        value: '(ENOTFOUND) tenant/user [tenant] not found',
      });
      expect(third.payload.tags.sqlState).toBe('XX000');
      expect(raw + third.raw).not.toMatch(/leavetrack_app|testprojectref/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends at most 30 reports a minute in all', async () => {
    const { captureError } = await load({ SENTRY_DSN: DSN });
    for (let i = 0; i < 40; i++) await captureError(new Error(`failure ${i}`), { source: 'route' });
    expect(fetchSpy).toHaveBeenCalledTimes(30);
  });

  it('within a request, sends after the response — never while the user waits', async () => {
    const after = vi.fn();
    vi.doMock('next/server', () => ({ after }));
    try {
      const { captureError, checkIn } = await load({ SENTRY_DSN: DSN });
      await captureError(new Error('boom'), { source: 'route' });
      await checkIn('error', 10);
      expect(fetchSpy).not.toHaveBeenCalled(); // nothing sent yet
      expect(after).toHaveBeenCalledTimes(2);
      for (const [job] of after.mock.calls) await (job as () => Promise<void>)();
      expect(fetchSpy).toHaveBeenCalledTimes(2); // sent once the response is out
    } finally {
      vi.doUnmock('next/server');
    }
  });

  it('cuts a long path to 200 characters', async () => {
    const { captureError } = await load({ SENTRY_DSN: DSN });
    await captureError(new Error('boom'), { source: 'route', path: `/api/${'ab.'.repeat(2000)}` });
    const { payload } = sent();
    expect(payload.tags.path.length).toBeLessThanOrEqual(200);
    expect(payload.transaction.length).toBeLessThanOrEqual(200);
  });
});

describe('captureBrowserError (TASK-032)', () => {
  const REPORT = {
    kind: 'uncaught',
    type: 'TypeError',
    message: 'Cannot read properties of undefined (reading maya.santos@example.com)',
    path: '/requests',
    browser: 'Chrome mobile',
  };

  it('sends a scrubbed browser event, tagged as one — only with a DSN', async () => {
    let monitoring = await load();
    await monitoring.captureBrowserError(REPORT);
    expect(fetchSpy).not.toHaveBeenCalled();

    monitoring = await load({ SENTRY_DSN: DSN, APP_ENV: 'production' });
    await monitoring.captureBrowserError({ ...REPORT, digest: '42', path: '/requests?x=1#y' });
    const { payload, raw } = sent();
    expect(payload).toMatchObject({
      platform: 'javascript',
      level: 'error',
      environment: 'production',
      transaction: '/requests',
      tags: {
        source: 'browser',
        kind: 'uncaught',
        browser: 'Chrome mobile',
        digest: '42',
        path: '/requests',
      },
      exception: {
        values: [
          { type: 'TypeError', value: 'Cannot read properties of undefined (reading [email])' },
        ],
      },
    });
    expect(raw).not.toMatch(/maya|x=1/);
  });

  it.each([
    [
      'Chrome',
      'TypeError: boom\n    at onClick (https://leave-track.example/_next/static/chunks/app-1a2b.js:1:2345)\n    at https://leave-track.example/_next/static/chunks/framework.js:9:87',
    ],
    [
      'Safari',
      'onClick@https://leave-track.example/_next/static/chunks/app-1a2b.js:1:2345\n@https://leave-track.example/_next/static/chunks/framework.js:9:87',
    ],
    [
      'Firefox',
      'onClick@https://leave-track.example/_next/static/chunks/app-1a2b.js:1:2345\n@https://leave-track.example/_next/static/chunks/framework.js:9:87\n',
    ],
  ])('reads a %s stack into frames, without the origin, oldest call first', async (_, stack) => {
    const { browserErrorEvent } = await load({ SENTRY_DSN: DSN });
    const frames = browserErrorEvent({ ...REPORT, stack }).exception.values[0]!.stacktrace!.frames;
    expect(frames).toEqual([
      { filename: '/_next/static/chunks/framework.js', lineno: 9, colno: 87, in_app: true },
      {
        function: 'onClick',
        filename: '/_next/static/chunks/app-1a2b.js',
        lineno: 1,
        colno: 2345,
        in_app: true,
      },
    ]);
  });

  it('marks a frame from another script as not the app’s, and ignores lines that aren’t frames', async () => {
    const { browserErrorEvent } = await load({ SENTRY_DSN: DSN });
    const stack = 'Error: x\nnot a frame\nrun@https://cdn.example/lib.js:3:4\n[native code]';
    expect(browserErrorEvent({ ...REPORT, stack }).exception.values[0]!.stacktrace!.frames).toEqual(
      [{ function: 'run', filename: '/lib.js', lineno: 3, colno: 4, in_app: false }],
    );
  });

  it('server stacks parse as before (the message line is skipped)', async () => {
    const { errorEvent } = await load({ SENTRY_DSN: DSN });
    const error = new Error('x');
    error.stack = 'Error: x at a:1:2\n    at run (/var/task/.next/server/app.js:10:20)';
    expect(errorEvent(error, { source: 'route' }).exception.values[0]!.stacktrace!.frames).toEqual([
      {
        function: 'run',
        filename: '/var/task/.next/server/app.js',
        lineno: 10,
        colno: 20,
        in_app: true,
      },
    ]);
  });

  it('sends the same browser error once per 30s, within the shared 30-a-minute cap', async () => {
    const { captureBrowserError, captureError } = await load({ SENTRY_DSN: DSN });
    for (let i = 0; i < 5; i += 1) await captureBrowserError(REPORT);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 40; i += 1)
      await captureError(new Error(`server ${i}`), { source: 'route' });
    await captureBrowserError({ ...REPORT, message: 'another one' });
    expect(fetchSpy).toHaveBeenCalledTimes(30);
  });

  it('takes at most 10 a minute and 100 a day, leaving room for server errors (validate)', async () => {
    vi.useFakeTimers();
    try {
      const { captureBrowserError, captureError, BROWSER_LIMITS } = await load({ SENTRY_DSN: DSN });
      // Made-up reports, each different, as fast as a script can send them.
      for (let i = 0; i < 50; i += 1) {
        await captureBrowserError({ ...REPORT, message: `made up ${i}` });
      }
      expect(fetchSpy).toHaveBeenCalledTimes(BROWSER_LIMITS.perMinute);
      // Server errors still get through in the same minute.
      for (let i = 0; i < 5; i += 1)
        await captureError(new Error(`server ${i}`), { source: 'route' });
      expect(fetchSpy).toHaveBeenCalledTimes(BROWSER_LIMITS.perMinute + 5);

      // A minute at a time, the day's 100 run out — and come back the next day.
      for (let minute = 1; minute <= 12; minute += 1) {
        vi.advanceTimersByTime(60_000);
        for (let i = 0; i < 10; i += 1) {
          await captureBrowserError({ ...REPORT, message: `minute ${minute} #${i}` });
        }
      }
      const browserSends = () =>
        fetchSpy.mock.calls.filter(([, init]) =>
          String((init as RequestInit).body).includes('"platform":"javascript"'),
        ).length;
      expect(browserSends()).toBe(BROWSER_LIMITS.perDay);
      vi.advanceTimersByTime(24 * 60 * 60_000);
      await captureBrowserError({ ...REPORT, message: 'the next day' });
      expect(browserSends()).toBe(BROWSER_LIMITS.perDay + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a duplicate doesn’t use up the browser allowance', async () => {
    const { captureBrowserError, BROWSER_LIMITS } = await load({ SENTRY_DSN: DSN });
    for (let i = 0; i < 50; i += 1) await captureBrowserError(REPORT);
    for (let i = 1; i < BROWSER_LIMITS.perMinute; i += 1) {
      await captureBrowserError({ ...REPORT, message: `other ${i}` });
    }
    expect(fetchSpy).toHaveBeenCalledTimes(BROWSER_LIMITS.perMinute);
  });

  it('strips the query string and fragment from any URL in a message or a frame (AC3)', async () => {
    const { browserErrorEvent, scrub } = await load({ SENTRY_DSN: DSN });
    expect(
      scrub('Failed to fetch https://leave-track.example/api/x?name=Jane+Doe&dob=1990-01-01'),
    ).toBe('Failed to fetch https://leave-track.example/api/x');
    expect(scrub('see http://a.example/p#section-2 and https://b.example/?q=1')).toBe(
      'see http://a.example/p and https://b.example/',
    );
    const stack = 'run@https://leave-track.example/_next/static/chunks/a.js?dpl=dpl_abc123:1:2';
    expect(
      browserErrorEvent({ ...REPORT, stack }).exception.values[0]!.stacktrace!.frames[0],
    ).toMatchObject({
      filename: '/_next/static/chunks/a.js',
      lineno: 1,
      colno: 2,
    });
  });

  it('logs only a report within the limits — never the message — even without a DSN', async () => {
    const warn = vi.fn();
    const child = { warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() };
    vi.doMock('@/lib/logger', () => ({ logger: { child: () => child } }));
    try {
      const { captureBrowserError, BROWSER_LIMITS } = await load();
      for (let i = 0; i < 50; i += 1) {
        await captureBrowserError({ ...REPORT, message: `made up ${i}` });
      }
      const reported = warn.mock.calls.filter(([, msg]) => msg === 'Browser error reported');
      expect(reported).toHaveLength(BROWSER_LIMITS.perMinute);
      expect(reported[0]![0]).toEqual({
        kind: 'uncaught',
        type: 'TypeError',
        path: '/requests',
        browser: 'Chrome mobile',
      });
      expect(JSON.stringify(reported)).not.toMatch(/made up|maya/);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.doUnmock('@/lib/logger');
    }
  });

  it('never throws', async () => {
    const { captureBrowserError } = await load({ SENTRY_DSN: DSN });
    fetchSpy.mockRejectedValueOnce(new Error('offline'));
    await expect(captureBrowserError(REPORT)).resolves.toBeUndefined();
  });
});

describe('captureMessage', () => {
  it('sends a scrubbed warning, only with a DSN', async () => {
    let monitoring = await load();
    await monitoring.captureMessage('caught up', 'warning', { source: 'accrual' });
    expect(fetchSpy).not.toHaveBeenCalled();

    monitoring = await load({ SENTRY_DSN: DSN });
    await monitoring.captureMessage('Accrual caught up for hr@example.com', 'warning', {
      source: 'accrual',
    });
    expect(sent().payload).toMatchObject({
      level: 'warning',
      message: 'Accrual caught up for [email]',
      tags: { source: 'accrual' },
    });
  });
});

describe('checkIn (AC2: the accrual monitor)', () => {
  it('sends a check-in that creates and configures the monitor', async () => {
    const { checkIn, ACCRUAL_MONITOR } = await load({ SENTRY_DSN: DSN, APP_ENV: 'production' });
    await checkIn('error', 1500);
    const { item, payload } = sent();
    expect(item).toEqual({ type: 'check_in' });
    expect(payload).toMatchObject({
      monitor_slug: ACCRUAL_MONITOR,
      status: 'error',
      duration: 1.5,
      environment: 'production',
      monitor_config: {
        schedule: { type: 'crontab', value: '5 0 * * *' },
        timezone: 'UTC',
        checkin_margin: 60,
        max_runtime: 10,
        failure_issue_threshold: 1,
      },
    });
    expect(payload.check_in_id).toMatch(/^[0-9a-f]{32}$/);
  });

  it('is never rate-limited — the monitor needs every run', async () => {
    const { captureError, checkIn } = await load({ SENTRY_DSN: DSN });
    for (let i = 0; i < 30; i++) await captureError(new Error(`failure ${i}`), { source: 'route' });
    await checkIn('ok', 10);
    expect(sent(30).item).toEqual({ type: 'check_in' });
  });

  it('sends nothing without a DSN, and never throws', async () => {
    let monitoring = await load();
    await monitoring.checkIn('ok', 10);
    expect(fetchSpy).not.toHaveBeenCalled();
    monitoring = await load({ SENTRY_DSN: DSN });
    fetchSpy.mockRejectedValueOnce(new Error('offline'));
    await expect(monitoring.checkIn('ok', 10)).resolves.toBeUndefined();
  });
});
