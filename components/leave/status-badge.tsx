import { Ban, Check, Clock, X, type LucideIcon } from 'lucide-react';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { STATUS_LABELS, type LeaveStatus } from '@/lib/types/domain';

const STATUS_STYLE: Record<LeaveStatus, { variant: BadgeProps['variant']; icon: LucideIcon }> = {
  pending: { variant: 'warning', icon: Clock },
  approved: { variant: 'success', icon: Check },
  rejected: { variant: 'danger', icon: X },
  // Withdrawn by the employee (TASK-036): neutral, not a failure.
  cancelled: { variant: 'neutral', icon: Ban },
};

/** Status is never conveyed by color alone — icon + label always present. */
export function StatusBadge({ status }: { status: LeaveStatus }) {
  const { variant, icon: Icon } = STATUS_STYLE[status];
  return (
    <Badge variant={variant}>
      <Icon aria-hidden />
      {STATUS_LABELS[status]}
    </Badge>
  );
}
