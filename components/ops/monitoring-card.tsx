'use client';

import { Activity, Bug, CircleCheck, CircleOff } from 'lucide-react';
import { useState } from 'react';
import { EarlyAccrual } from '@/components/ops/early-accrual';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import type { ApiResponse } from '@/lib/api/response';
import { type ISODate, type ISODateTime } from '@/lib/types/domain';
import { formatDateTime } from '@/lib/utils/dates';

/**
 * HR's view of monitoring (TASK-023): is error reporting on, when did accrual last run, and a
 * button that sends a test error through the real error path — for checking the setup (and
 * demoing it). Data comes in as props; the page loads it.
 */

export interface MonitoringCardProps {
  reportingOn: boolean;
  lastRun: { period: ISODate; ranAt: ISODateTime } | null;
  /** Couldn't load the last run. */
  error?: string | null;
  /** Showcase tools are on (DEMO_TOOLS=true): offer the early accrual (TASK-052). */
  demoTools?: boolean;
}

type Notice = { kind: 'success' | 'error'; text: string } | null;

const SENT =
  'Test error sent. It appears in Sentry within a minute, with the email and token in it ' +
  'scrubbed. Sentry emails you the first time an issue appears.';
const NETWORK_ERROR = 'We couldn’t reach LeaveTrack. Check your connection and try again.';

/** The accrual period is a calendar date (the 1st): shown as it is, through UTC — never shifted. */
const monthFormatter = new Intl.DateTimeFormat('en-GB', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

export function MonitoringCard({
  reportingOn,
  lastRun,
  error = null,
  demoTools = false,
}: MonitoringCardProps) {
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  async function sendTestError() {
    setSending(true);
    setNotice(null);
    try {
      const response = await fetch('/api/ops/test-error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const body = (await response.json()) as ApiResponse<unknown>;
      // The route fails on purpose: the standard 500 envelope means the error went through.
      if (response.status === 500 && !body.success && body.error.code === 'INTERNAL') {
        setNotice({ kind: 'success', text: SENT });
      } else {
        setNotice({
          kind: 'error',
          text: body.success ? 'Something unexpected came back.' : body.error.message,
        });
      }
    } catch {
      setNotice({ kind: 'error', text: NETWORK_ERROR });
    } finally {
      setSending(false);
    }
  }

  return (
    <Card role="region" aria-labelledby="monitoring-title">
      <CardHeader
        title={<span id="monitoring-title">Monitoring</span>}
        description="Unexpected server errors and the daily accrual job are watched in Sentry."
      />
      <CardBody className="flex flex-col gap-4">
        <dl className="grid gap-3 text-sm sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-x-6">
          <dt className="font-medium text-fg">Error reporting</dt>
          <dd className="text-fg-muted">
            {reportingOn ? (
              <Badge variant="success">
                <CircleCheck aria-hidden />
                On
              </Badge>
            ) : (
              <>
                <Badge variant="neutral">
                  <CircleOff aria-hidden />
                  Off
                </Badge>{' '}
                Error reporting isn’t set up yet (production runbook, step 10).
              </>
            )}
          </dd>
          <dt className="font-medium text-fg">Last accrual</dt>
          <dd className="text-fg-muted">
            {error ? (
              <span className="text-rejected">{error}</span>
            ) : lastRun ? (
              <>
                {monthFormatter.format(new Date(`${lastRun.period}T00:00:00Z`))}, ran{' '}
                {formatDateTime(lastRun.ranAt)}
              </>
            ) : (
              'Not run yet'
            )}
          </dd>
        </dl>

        <div aria-live="polite" className="empty:hidden">
          {notice ? (
            <Alert live={false} variant={notice.kind === 'success' ? 'success' : 'error'}>
              {notice.text}
            </Alert>
          ) : null}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Button
            variant="secondary"
            leftIcon={<Bug aria-hidden />}
            onClick={() => void sendTestError()}
            isLoading={sending}
            disabled={!reportingOn}
            aria-describedby="test-error-hint"
          >
            Send a test error
          </Button>
          <p id="test-error-hint" className="flex items-center gap-1.5 text-sm text-fg-muted">
            <Activity aria-hidden className="size-4 shrink-0" />
            {reportingOn
              ? 'Checks the whole path: this server → Sentry → your inbox.'
              : 'Turn error reporting on first.'}
          </p>
        </div>
        {demoTools ? <EarlyAccrual /> : null}
      </CardBody>
    </Card>
  );
}
