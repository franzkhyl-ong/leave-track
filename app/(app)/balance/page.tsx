import { CalendarPlus, Info } from 'lucide-react';
import { type Metadata } from 'next';
import { BalanceGrid } from '@/components/leave/balance-grid';
import { CtoCredits } from '@/components/leave/cto-credits';
import { MyCtoClaims } from '@/components/leave/my-cto-claims';
import { PageHeader } from '@/components/layout/page-header';
import { ButtonLink } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { requireSession } from '@/lib/auth/session';
import { getCtoCredits } from '@/lib/data/cto';
import { getMyCtoClaims } from '@/lib/data/cto-claims';
import { getBalanceSummaries, latestAccrualAt } from '@/lib/data/leave-balances';
import { loadOrError } from '@/lib/data/load';
import { formatDate, todayISO } from '@/lib/utils/dates';

export const metadata: Metadata = { title: 'Balance' };

export default async function BalancePage() {
  const { user } = await requireSession();
  // One clock read, so the CTO card and its credit list agree on what has expired.
  const today = todayISO();
  const [balances, cto] = await Promise.all([
    loadOrError(() => getBalanceSummaries(user.id, undefined, { today }), 'your balance'),
    loadOrError(() => getCtoCredits(user.id, undefined, { today }), 'your CTO credits'),
  ]);
  const claims = await loadOrError(() => getMyCtoClaims(user.id), 'your CTO claims');
  const accruedAt = balances.data ? latestAccrualAt(balances.data) : null;

  return (
    <>
      <PageHeader
        title="My balance"
        description={
          accruedAt
            ? `Updated with the monthly accrual on ${formatDate(accruedAt)}.`
            : 'Balances update with the monthly accrual on the 1st.'
        }
        actions={
          <ButtonLink href="/requests/new" leftIcon={<CalendarPlus aria-hidden />}>
            Request leave
          </ButtonLink>
        }
      />
      <h2 className="sr-only">Balance by leave type</h2>
      <BalanceGrid balances={balances.data ?? []} error={balances.error} />

      {/* Compensatory time off, earned as credits (TASK-045). */}
      <section aria-labelledby="cto-heading" className="mt-8">
        <h2 id="cto-heading" className="mb-3 text-lg font-semibold text-fg">
          CTO credits
        </h2>
        <CtoCredits credits={cto.data?.credits ?? []} error={cto.error} />
      </section>

      {/* Claiming CTO for extra work, decided by your reviewer (TASK-047). */}
      <section aria-labelledby="cto-claims-heading" className="mt-8">
        <h2 id="cto-claims-heading" className="mb-3 text-lg font-semibold text-fg">
          CTO claims
        </h2>
        <MyCtoClaims claims={claims.data ?? []} today={today} error={claims.error} />
      </section>

      <Card className="mt-6">
        <CardBody className="flex gap-3">
          <Info aria-hidden className="mt-0.5 size-5 shrink-0 text-info" />
          <div className="text-sm text-fg">
            <h2 className="font-semibold">How balances work</h2>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-fg-muted">
              <li>
                Balances grow automatically on the 1st of each month, based on your leave policy.
              </li>
              <li>Pending requests are shown separately and only deducted once approved.</li>
              <li>
                Vacation, Sick, Unpaid and CTO are tracked independently — using one never affects
                another.
              </li>
              <li>
                CTO isn’t accrued: it’s credited when you work extra, and each credit can be used
                for 3 months after the day you worked.
              </li>
            </ul>
          </div>
        </CardBody>
      </Card>
    </>
  );
}
