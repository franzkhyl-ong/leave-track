import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CLIENT_ERRORS_PATH,
  MAX_REPORTS_PER_PAGE,
  reportBrowserError,
  resetBrowserReporting,
} from '@/lib/monitoring/browser';

/**
 * TASK-032 — the browser side of error reporting (lib/monitoring/browser.ts), in jsdom. What a
 * report may contain (AC3: the path only, no form values), that one error is sent once and at
 * most 5 a page, and that reporting never throws whatever the browser does.
 */

const beacon = vi.fn();
const fetchSpy = vi.fn();

/** The JSON bodies sent, by beacon or fetch. */
async function bodies(): Promise<Record<string, unknown>[]> {
  const fromBeacon = await Promise.all(
    beacon.mock.calls.map(async ([, blob]) => JSON.parse(await (blob as Blob).text())),
  );
  const fromFetch = fetchSpy.mock.calls.map(([, init]) =>
    JSON.parse((init as RequestInit).body as string),
  );
  return [...fromBeacon, ...fromFetch];
}

beforeEach(() => {
  resetBrowserReporting();
  beacon.mockReset().mockReturnValue(true);
  fetchSpy.mockReset().mockResolvedValue(new Response(null));
  vi.stubGlobal('fetch', fetchSpy);
  Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true });
  window.history.replaceState(null, '', '/requests/new?email=maya.santos%40example.com#reason');
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('reportBrowserError', () => {
  it('sends only the listed fields, to our own endpoint, with the path and no query or fragment (AC3)', async () => {
    // A form value on the page must not travel with the report.
    document.body.innerHTML = '<input name="reason" value="my private reason">';
    const error = new TypeError('Cannot read properties of undefined');
    reportBrowserError(error, 'uncaught');

    expect(beacon).toHaveBeenCalledOnce();
    expect(beacon.mock.calls[0]![0]).toBe(CLIENT_ERRORS_PATH);
    expect((beacon.mock.calls[0]![1] as Blob).type).toBe('application/json');
    const [body] = await bodies();
    expect(Object.keys(body!).sort()).toEqual(['kind', 'message', 'path', 'stack', 'type']);
    expect(body).toMatchObject({
      kind: 'uncaught',
      type: 'TypeError',
      message: 'Cannot read properties of undefined',
      path: '/requests/new',
    });
    expect(JSON.stringify(body)).not.toMatch(/email|maya|reason|private/);
  });

  it('carries Next’s digest when the boundary’s error has one', async () => {
    const error = Object.assign(new Error('An error occurred in the Server Components render.'), {
      digest: '1234567890',
    });
    reportBrowserError(error, 'boundary');
    expect((await bodies())[0]).toMatchObject({ kind: 'boundary', digest: '1234567890' });
  });

  it('describes a thrown string or object too', async () => {
    reportBrowserError('plain string', 'rejection');
    reportBrowserError({ code: 42 }, 'rejection');
    reportBrowserError(undefined, 'rejection');
    expect((await bodies()).map(({ type, message }) => ({ type, message }))).toEqual([
      { type: 'string', message: 'plain string' },
      { type: 'object', message: '[object Object]' },
      { type: 'undefined', message: 'undefined' },
    ]);
  });

  it('cuts every field to the endpoint’s maximums', async () => {
    const error = new Error('m'.repeat(5000));
    error.name = 'N'.repeat(500);
    error.stack = 's'.repeat(20_000);
    reportBrowserError(error, 'uncaught');
    const [body] = await bodies();
    expect((body!.type as string).length).toBe(100);
    expect((body!.message as string).length).toBe(1000);
    expect((body!.stack as string).length).toBe(8000);
  });

  it('sends one error once — the same object, or the same type and message', async () => {
    const error = new Error('boom');
    reportBrowserError(error, 'boundary');
    reportBrowserError(error, 'uncaught'); // the boundary and window both saw it
    reportBrowserError(new Error('boom'), 'uncaught'); // a re-render throwing it again
    expect(await bodies()).toHaveLength(1);
  });

  it(`sends at most ${MAX_REPORTS_PER_PAGE} reports a page load`, async () => {
    for (let i = 0; i < 20; i += 1) reportBrowserError(new Error(`failure ${i}`), 'uncaught');
    expect(await bodies()).toHaveLength(MAX_REPORTS_PER_PAGE);
  });

  it('drops control characters the endpoint would refuse, instead of losing the report', async () => {
    const error = new Error('\u001b[31mred\u001b[0m and a NUL\u0000 here');
    reportBrowserError(error, 'uncaught');
    expect((await bodies())[0]!.message).toBe('[31mred[0m and a NUL here');
  });

  it('always lets one error-screen report through, however noisy the page was before it', async () => {
    for (let i = 0; i < 10; i += 1) reportBrowserError(new Error(`noise ${i}`), 'uncaught');
    reportBrowserError(new Error('render failed'), 'boundary');
    reportBrowserError(new Error('render failed again'), 'boundary');
    const sent = await bodies();
    expect(sent).toHaveLength(MAX_REPORTS_PER_PAGE + 1);
    expect(sent.at(-1)).toMatchObject({ kind: 'boundary', message: 'render failed' });
  });

  it('falls back to fetch (keepalive, same-origin) when the beacon is refused or missing', async () => {
    beacon.mockReturnValue(false);
    reportBrowserError(new Error('refused beacon'), 'uncaught');
    Object.defineProperty(navigator, 'sendBeacon', { value: undefined, configurable: true });
    reportBrowserError(new Error('no beacon'), 'uncaught');

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(CLIENT_ERRORS_PATH);
    expect(init).toMatchObject({
      method: 'POST',
      keepalive: true,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
    });
  });

  it('never throws, whatever the browser does', () => {
    beacon.mockImplementation(() => {
      throw new Error('beacon blew up');
    });
    fetchSpy.mockImplementation(() => {
      throw new Error('fetch blew up');
    });
    expect(() => reportBrowserError(new Error('one'), 'uncaught')).not.toThrow();
    fetchSpy.mockRejectedValue(new Error('offline'));
    expect(() => reportBrowserError(new Error('two'), 'uncaught')).not.toThrow();
    const hostile = {
      get message() {
        throw new Error('getter');
      },
    };
    expect(() => reportBrowserError(hostile, 'rejection')).not.toThrow();
  });
});
