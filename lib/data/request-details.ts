import type postgres from 'postgres';
import { getDb } from '@/lib/db/client';
import { selectRequestViews, toRequestView, type RequestViewRow } from '@/lib/data/request-views';
import { type AuditAction, type RequestDetails, type Role } from '@/lib/types/domain';

/**
 * One request for its own page (TASK-041). Who may see it is decided in the query (rule 1): the
 * requester, their manager (a leaver's request too — a history read, rule 7), whoever decided it,
 * and any HR admin, who can read every request in the audit report already. Unknown, not yours
 * and soft-deleted all come back as `null`, so the page can't reveal that a request exists.
 *
 * One statement, so the request, its history and the flags are one snapshot.
 */

interface HistoryJson {
  id: string;
  action: AuditAction;
  occurredAt: string;
  actorId: string;
  actorName: string;
  actorRole: Role;
}

interface DetailsRow extends RequestViewRow {
  canCancel: boolean;
  isManager: boolean;
  canReview: boolean;
  history: HistoryJson[];
}

export async function getRequestDetails(
  viewerId: string,
  requestId: string,
  sql: postgres.Sql = getDb(),
): Promise<RequestDetails | null> {
  const [row] = await sql<DetailsRow[]>`
    with me as (
      -- The role from users, never from the request (ADR-E003); a leaver is no HR admin.
      -- Each queue follows the role, as in lib/data/team.ts (code review).
      select
        coalesce(bool_or(role = 'hr_admin' and deactivated_at is null), false) as hr,
        coalesce(bool_or(role = 'manager' and deactivated_at is null), false) as manager
      from users where id = ${viewerId}
    )
    select
      v.*,
      v.status = 'pending' and v."userId" = ${viewerId} as "canCancel",
      -- The approval queues' own rule: your reports, or — for HR — people with no manager, never
      -- yourself. Deciding still goes through Approvals and its locked scope.
      -- coalesce: with no manager, manager_id = me is null, not false.
      coalesce(v.status = 'pending' and (
        ((select manager from me) and ru.manager_id = ${viewerId})
        or ((select hr from me) and ru.manager_id is null and v."userId" <> ${viewerId})
      ), false) as "canReview",
      coalesce(ru.manager_id = ${viewerId}, false) as "isManager",
      coalesce(
        (select json_agg(json_build_object(
            'id', a.id,
            'action', a.action,
            'occurredAt', a.occurred_at,
            'actorId', actor.id,
            'actorName', actor.name,
            'actorRole', actor.role
          ) order by a.occurred_at, a.id)
         from audit_log a
         join users actor on actor.id = a.actor_id
         where a.leave_request_id = v.id),
        '[]'::json
      ) as history
    from (
      ${selectRequestViews(sql)}
      where r.id = ${requestId}
        and not r.is_deleted
        and (
          r.user_id = ${viewerId}
          or u.manager_id = ${viewerId}
          or r.decided_by = ${viewerId}
          or (select hr from me)
        )
    ) v
    join users ru on ru.id = v."userId"`;
  if (!row) return null;
  const { canCancel, canReview, isManager, history, ...view } = row;
  return {
    request: toRequestView(view),
    canCancel,
    canReview,
    isManager,
    history: history.map((entry) => ({
      id: entry.id,
      action: entry.action,
      occurredAt: new Date(entry.occurredAt).toISOString(),
      actor: { id: entry.actorId, name: entry.actorName, role: entry.actorRole },
    })),
  };
}
