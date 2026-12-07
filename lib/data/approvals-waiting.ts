import type postgres from 'postgres';
import { countPendingCtoClaims } from '@/lib/data/cto-claims';
import { countPendingApprovals, type ApproverIdentity } from '@/lib/data/team';
import { getDb } from '@/lib/db/client';

/**
 * The Approvals nav badge (TASK-047): leave requests and CTO claims waiting for this approver,
 * each counted in SQL with its queue's own scope.
 */
export async function countApprovalsWaiting(
  approver: ApproverIdentity,
  sql: postgres.Sql = getDb(),
): Promise<number> {
  const [requests, claims] = await Promise.all([
    countPendingApprovals(approver, sql),
    countPendingCtoClaims(approver, sql),
  ]);
  return requests + claims;
}
