import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ErrorBoundary from '@/app/error';
import GlobalError from '@/app/global-error';

/**
 * TASK-032 — the error boundaries report what they catch (a render error never reaches window's
 * 'error' event), once, and still show the same screen.
 */

const reportBrowserError = vi.hoisted(() => vi.fn());
vi.mock('@/lib/monitoring/browser', () => ({ reportBrowserError }));
vi.mock('geist/font/sans', () => ({ GeistSans: { variable: 'font-geist' } }));

beforeEach(() => {
  reportBrowserError.mockReset();
});

describe('app/error.tsx', () => {
  it('reports the caught error as "boundary", once, and shows the same screen', () => {
    const error = Object.assign(new Error('render failed'), { digest: 'abc123' });
    const { rerender } = render(<ErrorBoundary error={error} retry={() => undefined} />);
    rerender(<ErrorBoundary error={error} retry={() => undefined} />);

    expect(reportBrowserError).toHaveBeenCalledOnce();
    expect(reportBrowserError).toHaveBeenCalledWith(error, 'boundary');
    expect(screen.getByRole('heading', { level: 1, name: 'Something went wrong' })).toBeVisible();
    expect(screen.getByText('Reference: abc123')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });

  it('reports a new error when the boundary catches another one', () => {
    const { rerender } = render(
      <ErrorBoundary error={new Error('first')} retry={() => undefined} />,
    );
    rerender(<ErrorBoundary error={new Error('second')} retry={() => undefined} />);
    expect(reportBrowserError).toHaveBeenCalledTimes(2);
  });
});

describe('app/global-error.tsx', () => {
  it('reports the caught error as "boundary" and shows the last-resort screen', () => {
    const error = new Error('root layout failed');
    // It renders its own <html>; React warns when that lands inside the test's <div>.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<GlobalError error={error} retry={() => undefined} />);

    expect(reportBrowserError).toHaveBeenCalledWith(error, 'boundary');
    expect(screen.getByRole('heading', { name: 'LeaveTrack is having trouble' })).toBeVisible();
  });

  it('follows the device theme — it replaces the root layout and can’t read the cookie (TASK-034 AC5)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    document.documentElement.removeAttribute('data-theme'); // not left over from another render
    render(<GlobalError error={new Error('x')} retry={() => undefined} />);
    // React 19 renders the boundary's <html> onto the document's own. The dark tokens apply only
    // under a data-theme (app/globals.css), so without it this page would stay light on a dark
    // device.
    expect(document.documentElement).toHaveAttribute('data-theme', 'system');
    expect(screen.getByRole('button', { name: 'Try again' })).toHaveClass(
      'bg-action',
      'text-action-fg',
    );
  });
});
