import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MonitoringCard } from '@/components/ops/monitoring-card';

/** HR's Monitoring card (TASK-023). The API is a fetch spy. */

const fetchSpy = vi.fn();
function respond(status: number, body: unknown) {
  fetchSpy.mockResolvedValueOnce({ status, json: async () => body });
}

const LAST_RUN = { period: '2026-12-01', ranAt: '2026-12-01T00:07:00.000Z' };

beforeEach(() => {
  fetchSpy.mockReset();
  vi.stubGlobal('fetch', fetchSpy);
});

describe('MonitoringCard', () => {
  it('shows reporting on (text, not only colour) and the last accrual', () => {
    render(<MonitoringCard reportingOn lastRun={LAST_RUN} />);
    expect(screen.getByRole('region', { name: 'Monitoring' })).toBeInTheDocument();
    expect(screen.getByText('On')).toBeInTheDocument();
    // The period is a calendar date; the run time is Philippine time (TASK-038): 00:07 UTC is 08:07.
    expect(screen.getByText(/December 2026, ran/)).toHaveTextContent('01 Dec 2026, 08:07 PHT');
    expect(screen.getByRole('button', { name: 'Send a test error' })).toBeEnabled();
  });

  it('when reporting is off, says why and disables the button', () => {
    render(<MonitoringCard reportingOn={false} lastRun={null} />);
    expect(screen.getByText('Off')).toBeInTheDocument();
    expect(screen.getByText(/Error reporting isn’t set up yet/)).toBeInTheDocument();
    expect(screen.queryByText(/SENTRY_DSN/)).toBeNull(); // no developer jargon for HR
    expect(screen.getByText('Not run yet')).toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'Send a test error' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription('Turn error reporting on first.');
  });

  it('shows the last-run error state', () => {
    render(
      <MonitoringCard
        reportingOn
        lastRun={null}
        error="Couldn’t load the accrual status. Try again in a moment."
      />,
    );
    expect(
      screen.getByText('Couldn’t load the accrual status. Try again in a moment.'),
    ).toBeInTheDocument();
  });

  it('sends a test error and says it went through when the server fails on purpose', async () => {
    respond(500, {
      success: false,
      error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' },
    });
    const user = userEvent.setup();
    render(<MonitoringCard reportingOn lastRun={LAST_RUN} />);
    await user.click(screen.getByRole('button', { name: 'Send a test error' }));
    expect(await screen.findByText(/Test error sent/)).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith('/api/ops/test-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
  });

  it('shows the server’s message for anything else, and a network failure', async () => {
    respond(403, {
      success: false,
      error: { code: 'FORBIDDEN', message: 'Only HR can send a test error' },
    });
    const user = userEvent.setup();
    render(<MonitoringCard reportingOn lastRun={LAST_RUN} />);
    const button = screen.getByRole('button', { name: 'Send a test error' });
    await user.click(button);
    expect(await screen.findByText('Only HR can send a test error')).toBeInTheDocument();

    fetchSpy.mockRejectedValueOnce(new TypeError('offline'));
    await user.click(button);
    expect(await screen.findByText(/couldn’t reach LeaveTrack/)).toBeInTheDocument();
    await waitFor(() => expect(button).toBeEnabled());
  });
});
