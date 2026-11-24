import { Sun } from 'lucide-react';
import { LeaveTypeTag } from '@/components/leave/leave-type-tag';
import { Avatar } from '@/components/ui/avatar';
import { EmptyState } from '@/components/ui/empty-state';
import { type LeaveRequestView } from '@/lib/types/domain';
import { formatDateRange } from '@/lib/utils/dates';

/** Approved team leave overlapping the current week. */
export function OnLeaveList({ requests }: { requests: LeaveRequestView[] }) {
  if (requests.length === 0) {
    return (
      <EmptyState
        icon={Sun}
        title="Everyone’s in this week"
        description="No approved leave on your team for this week."
        className="py-6"
      />
    );
  }
  return (
    <ul className="divide-y divide-border">
      {requests.map((request) => (
        <li key={request.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
          <Avatar name={request.requester.name} size="sm" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-fg">{request.requester.name}</p>
            <p className="text-xs text-fg-muted">
              {formatDateRange(request.startDate, request.endDate)}
            </p>
          </div>
          <LeaveTypeTag name={request.leaveType.name} />
        </li>
      ))}
    </ul>
  );
}
