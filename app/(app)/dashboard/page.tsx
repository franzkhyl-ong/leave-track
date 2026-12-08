import { CalendarPlus, ClipboardCheck, FileClock, Hourglass, Users } from 'lucide-react';
import { type Metadata } from 'next';
import Link from 'next/link';
import { BalanceGrid } from '@/components/leave/balance-grid';
import { NextLeave } from '@/components/leave/next-leave';
import { OnLeaveList } from '@/components/leave/on-leave-list';
import { RequestList } from '@/components/leave/request-list';
import { AttentionLines } from '@/components/leave/attention-lines';
import { StatTile } from '@/components/leave/stat-tile';
import { MonitoringCard } from '@/components/ops/monitoring-card';
import { PageHeader } from '@/components/layout/page-header';
import { Alert } from '@/components/ui/alert';
import { ButtonLink } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { requireSession } from '@/lib/auth/session';
import { getLastAccrualRun } from '@/lib/data/accrual';
import { demoToolsOn } from '@/lib/env';
import { getOrgStats } from '@/lib/data/audit';
import { getBalanceSummaries } from '@/lib/data/leave-balances';
import { getMyNextLeave, getMyRequests } from '@/lib/data/leave-requests';
import { loadOrError } from '@/lib/data/load';
import { getTeamSummary, type TeamSummary } from '@/lib/data/team';
import { isMonitoringOn } from '@/lib/monitoring/sentry';
import { type OrgStats } from '@/lib/types/domain';
import { monthSoFar, todayISO, weekOf } from '@/lib/utils/dates';

export const metadata: Metadata = { title: 'Home' };

export default async function DashboardPage() {
  const { user, role } = await requireSession();
  const firstName = user.name.split(' ')[0];
  const today = todayISO();
  const [balances, recent, next] = await Promise.all([
    loadOrError(() => getBalanceSummaries(user.id), 'your balance'),
    loadOrError(() => getMyRequests(user.id, { limit: 4 }), 'your requests'),
    loadOrError(() => getMyNextLeave(user.id, undefined, { today }), 'your next leave'),
  ]);

  return (
    <>
      <PageHeader
        title={`Hi, ${firstName}`}
        description="Here’s your leave at a glance."
        actions={
          <ButtonLink href="/requests/new" leftIcon={<CalendarPlus aria-hidden />}>
            Request leave
          </ButtonLink>
        }
      />

      {role === 'manager' ? <ManagerSummary managerId={user.id} /> : null}
      {role === 'hr_admin' ? <HrSummary /> : null}

      {/* Everyone's own leave, managers and HR included (TASK-044). */}
      <section aria-labelledby="next-leave-heading" className="mt-8 first:mt-0">
        <h2 id="next-leave-heading" className="sr-only">
          Your next leave
        </h2>
        <NextLeave next={next.data} error={next.error} />
      </section>

      <section aria-labelledby="balances-heading" className="mt-8">
        <div className="mb-3 flex items-center justify-between gap-4">
          <h2 id="balances-heading" className="text-lg font-semibold text-fg">
            My balance
          </h2>
          <Link
            href="/balance"
            className="inline-flex min-h-10 items-center text-sm font-medium text-primary hover:underline"
          >
            View details
          </Link>
        </div>
        <BalanceGrid balances={balances.data ?? []} error={balances.error} />
      </section>

      <Card className="mt-8">
        <CardHeader
          title="Recent requests"
          action={
            <Link
              href="/requests"
              className="inline-flex min-h-10 items-center text-sm font-medium text-primary hover:underline"
            >
              View all
            </Link>
          }
        />
        <div className="mt-4 border-t border-border">
          <RequestList
            requests={recent.data?.requests ?? []}
            error={recent.error}
            caption="Recent leave requests"
          />
        </div>
      </Card>
    </>
  );
}

async function ManagerSummary({ managerId }: { managerId: string }) {
  const summary = await loadOrError(() => {
    // One clock read, so the week and the counts can't straddle Manila midnight.
    const today = todayISO();
    return getTeamSummary(managerId, weekOf(today), undefined, { today });
  }, 'your team summary');

  return (
    <section aria-labelledby="team-heading" className="mb-8">
      <h2 id="team-heading" className="sr-only">
        My team
      </h2>
      {summary.data ? <TeamTiles summary={summary.data} /> : null}
      {summary.error ? (
        <Alert variant="error" title="Couldn’t load your team">
          {summary.error}
        </Alert>
      ) : null}
    </section>
  );
}

function TeamTiles({ summary }: { summary: TeamSummary }) {
  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)]">
      <StatTile
        label="Awaiting your decision"
        value={summary.pendingCount}
        hint="Open approvals"
        href="/approvals"
        icon={ClipboardCheck}
        details={<AttentionLines summary={summary} />}
      />
      <StatTile
        label="Direct reports"
        value={summary.reportCount}
        hint="On your team"
        icon={Users}
      />
      <Card>
        <CardHeader
          as="h3"
          title="Out this week"
          action={
            <Link
              href="/calendar?view=team"
              className="inline-flex min-h-10 items-center text-sm font-medium text-primary hover:underline"
            >
              Team calendar
            </Link>
          }
        />
        <CardBody className="pt-3 md:pt-4">
          <OnLeaveList requests={summary.onLeave} />
        </CardBody>
      </Card>
    </div>
  );
}

async function HrSummary() {
  // One clock read for the count and the link it opens, so both name the same Manila month.
  const now = new Date();
  const [stats, lastRun] = await Promise.all([
    loadOrError(() => getOrgStats(now), 'the organisation summary'),
    loadOrError(() => getLastAccrualRun(), 'the accrual status'),
  ]);
  return (
    <section aria-labelledby="org-heading" className="mb-8">
      <h2 id="org-heading" className="sr-only">
        Organisation
      </h2>
      {stats.data ? <OrgTiles stats={stats.data} now={now} /> : null}
      {stats.error ? (
        <Alert variant="error" title="Couldn’t load the organisation summary">
          {stats.error}
        </Alert>
      ) : null}
      {/* TASK-023: error reporting, the accrual job, and a test error. */}
      <div className="mt-4">
        <MonitoringCard
          reportingOn={isMonitoringOn()}
          lastRun={lastRun.data}
          error={lastRun.error}
          demoTools={demoToolsOn()}
        />
      </div>
    </section>
  );
}

/** The audit report for this month so far (Manila's) — what "Decided this month" counts. */
function thisMonthAuditHref(now: Date): string {
  const { from, to } = monthSoFar(todayISO(now));
  return `/audit?from=${from}&to=${to}`;
}

function OrgTiles({ stats, now }: { stats: OrgStats; now: Date }) {
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      <StatTile label="Headcount" value={stats.headcount} icon={Users} />
      {/* Every team's pending requests — HR's own queue is the Approvals badge. */}
      <StatTile label="Pending (all teams)" value={stats.pending} icon={Hourglass} />
      <StatTile
        label="Audit records"
        value={stats.auditEntries}
        hint="Run a report"
        href="/audit"
        icon={FileClock}
      />
      <StatTile
        label="Decided this month"
        value={stats.decidedThisMonth}
        hint="See them in the audit report"
        href={thisMonthAuditHref(now)}
        icon={ClipboardCheck}
      />
    </div>
  );
}
