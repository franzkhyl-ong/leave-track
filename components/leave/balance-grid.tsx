import { Wallet } from 'lucide-react';
import { BalanceCard, BalanceCardSkeleton } from '@/components/leave/balance-card';
import { Alert } from '@/components/ui/alert';
import { EmptyState } from '@/components/ui/empty-state';
import { type LeaveBalanceSummary } from '@/lib/types/domain';

interface BalanceGridProps {
  balances: LeaveBalanceSummary[];
  isLoading?: boolean;
  error?: string | null;
}

export function BalanceGrid({ balances, isLoading = false, error = null }: BalanceGridProps) {
  if (error) {
    return (
      <Alert variant="error" title="Couldn’t load your balance">
        {error}
      </Alert>
    );
  }

  if (isLoading) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-4" aria-busy="true">
        {/* One per leave type: Vacation, Sick, Unpaid, CTO (TASK-045). */}
        {Array.from({ length: 4 }, (_, index) => (
          <BalanceCardSkeleton key={index} />
        ))}
      </div>
    );
  }

  if (balances.length === 0) {
    return (
      <EmptyState
        icon={Wallet}
        title="No leave policy yet"
        description="HR hasn’t assigned you a leave policy. Your balances will appear here once they do."
      />
    );
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-4">
      {balances.map((summary) => (
        <BalanceCard key={summary.leaveType.id} summary={summary} />
      ))}
    </div>
  );
}
