import { ClipboardCheck, Inbox } from 'lucide-react';
import { ApprovalCard, type ApprovalCardProps } from '@/components/leave/approval-card';
import { Alert } from '@/components/ui/alert';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';

interface ApprovalQueueProps extends Pick<ApprovalCardProps, 'onApprove' | 'onReject'> {
  requests: ApprovalCardProps['request'][];
  variant: 'pending' | 'decided';
  isLoading?: boolean;
  error?: string | null;
  /** Who feeds this queue, for the empty state (e.g. HR reviews people with no manager). */
  emptyPendingDescription?: string;
}

/** The scope (direct reports, or HR's no-manager queue) is applied in the query, never here (US-04). */
export function ApprovalQueue({
  requests,
  variant,
  isLoading = false,
  error = null,
  onApprove,
  onReject,
  emptyPendingDescription = 'New requests from your direct reports will appear here.',
}: ApprovalQueueProps) {
  if (error) {
    return (
      <Alert variant="error" title="Couldn’t load the approval queue">
        {error}
      </Alert>
    );
  }

  if (isLoading) {
    return (
      <div className="flex max-w-3xl flex-col gap-4" aria-busy="true">
        {Array.from({ length: 4 }, (_, index) => (
          <Card key={index} className="flex flex-col gap-3 p-5">
            <div className="flex items-center gap-3">
              <Skeleton className="size-10 rounded-full" />
              <Skeleton className="h-4 w-40" />
            </div>
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-48 self-end" />
          </Card>
        ))}
      </div>
    );
  }

  if (requests.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={variant === 'pending' ? Inbox : ClipboardCheck}
          title={variant === 'pending' ? 'You’re all caught up' : 'No decisions yet'}
          description={
            variant === 'pending'
              ? emptyPendingDescription
              : 'Requests you approve or reject will be listed here.'
          }
        />
      </Card>
    );
  }

  return (
    // One column: a queue is worked through in order, and cards of different heights never sit
    // side by side (owner's review).
    <ul className="flex max-w-3xl flex-col gap-4">
      {requests.map((request) => (
        <li key={request.id}>
          <ApprovalCard request={request} onApprove={onApprove} onReject={onReject} />
        </li>
      ))}
    </ul>
  );
}
