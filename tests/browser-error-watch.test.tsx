import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BrowserErrorReporting } from '@/components/monitoring/browser-error-reporting';
import { resetBrowserReporting, watchBrowserErrors } from '@/lib/monitoring/browser';

/**
 * TASK-032 — what the browser reports on its own (watchBrowserErrors, mounted on every page by
 * BrowserErrorReporting in the root layout). Errors nothing caught and promises nobody awaited
 * are sent; another origin's "Script error." and a browser extension's errors aren't.
 */

const beacon = vi.fn();

async function sentBodies(): Promise<Record<string, unknown>[]> {
  return Promise.all(
    beacon.mock.calls.map(async ([, blob]) => JSON.parse(await (blob as Blob).text())),
  );
}

function errorEvent(init: ErrorEventInit) {
  window.dispatchEvent(new ErrorEvent('error', init));
}

/**
 * An error event while our watcher is gone. Vitest treats an error event that no listener on
 * window hears as an uncaught exception and fails the run, so another listener stands in for the
 * page's own (Next registers one too).
 */
function errorEventWithoutWatcher(init: ErrorEventInit) {
  const bystander = () => undefined;
  window.addEventListener('error', bystander);
  try {
    errorEvent(init);
  } finally {
    window.removeEventListener('error', bystander);
  }
}

function rejection(reason: unknown) {
  const event = new Event('unhandledrejection') as Event & { reason: unknown };
  Object.assign(event, { reason });
  window.dispatchEvent(event);
}

beforeEach(() => {
  resetBrowserReporting();
  beacon.mockReset().mockReturnValue(true);
  Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true });
});

describe('watchBrowserErrors', () => {
  it('reports an error nothing caught as "uncaught", and a rejected promise as "rejection"', async () => {
    const stop = watchBrowserErrors();
    errorEvent({ error: new Error('handler blew up'), message: 'handler blew up' });
    rejection(new Error('fetch failed'));
    errorEvent({ message: 'Uncaught ReferenceError: x is not defined' });
    stop();

    expect((await sentBodies()).map(({ kind, message }) => ({ kind, message }))).toEqual([
      { kind: 'uncaught', message: 'handler blew up' },
      { kind: 'rejection', message: 'fetch failed' },
      { kind: 'uncaught', message: 'Uncaught ReferenceError: x is not defined' },
    ]);
  });

  it('ignores another origin’s "Script error.", an empty event and a browser extension’s errors', () => {
    const stop = watchBrowserErrors();
    errorEvent({ message: 'Script error.' });
    errorEvent({});
    errorEvent({ error: new Error('ext'), filename: 'chrome-extension://abc/content.js' });
    const fromSafari = new Error('ext');
    fromSafari.stack = 'run@safari-web-extension://abc/script.js:1:2';
    errorEvent({ error: fromSafari });
    stop();
    expect(beacon).not.toHaveBeenCalled();
  });

  it('stops listening when cleaned up', () => {
    watchBrowserErrors()();
    errorEventWithoutWatcher({ error: new Error('after cleanup') });
    expect(beacon).not.toHaveBeenCalled();
  });
});

describe('BrowserErrorReporting', () => {
  it('listens while mounted, renders nothing, and stops when unmounted', () => {
    const { container, unmount } = render(<BrowserErrorReporting />);
    expect(container).toBeEmptyDOMElement();
    errorEvent({ error: new Error('while mounted') });
    unmount();
    errorEventWithoutWatcher({ error: new Error('after unmount') });
    expect(beacon).toHaveBeenCalledOnce();
  });
});
