/**
 * Domain types — mirror supabase/migrations/20261124000000_init.sql 1:1.
 * Row types use camelCase; the Day 1 data layer maps snake_case columns onto these.
 */

export const ROLES = ['employee', 'manager', 'hr_admin'] as const;
export type Role = (typeof ROLES)[number];

/** `cancelled`: the employee withdrew it while pending (TASK-036) — a status, never a delete. */
export const LEAVE_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];

export const AUDIT_ACTIONS = ['submitted', 'approved', 'rejected', 'cancelled'] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** ISO calendar date, `YYYY-MM-DD` (Postgres `date`). */
export type ISODate = string;
/** ISO 8601 timestamp with offset (Postgres `timestamptz`). */
export type ISODateTime = string;

// ── Table rows ───────────────────────────────────────────────────────────────

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  managerId: string | null;
}

export interface LeaveType {
  id: string;
  name: string;
  /** Accrued monthly into leave_balances (Vacation, Sick). */
  tracksBalance: boolean;
  /** Earned as credits (CTO, TASK-045): its balance comes from cto_credits. Never also tracked. */
  credited?: boolean;
}

export interface LeavePolicy {
  id: string;
  userId: string;
  leaveTypeId: string;
  accrualPerMonth: number;
}

export interface LeaveBalance {
  id: string;
  userId: string;
  leaveTypeId: string;
  balance: number;
  /** Last accrual; `null` when the row was created by a decision and never accrued. */
  updatedAt: ISODateTime | null;
}

/** One completed monthly accrual (TASK-017, ADR-LeaveTrack-E002). */
export interface AccrualRun {
  /** First day of the accrued month — a calendar date (the accrual job's month is UTC's, TASK-017). */
  period: ISODate;
  ranAt: ISODateTime;
  balancesUpdated: number;
}

export interface LeaveRequest {
  id: string;
  userId: string;
  leaveTypeId: string;
  startDate: ISODate;
  endDate: ISODate;
  /** Starts at midday on startDate (afternoon only). */
  startHalfDay: boolean;
  /** Ends at midday on endDate (morning only). */
  endHalfDay: boolean;
  reason: string;
  status: LeaveStatus;
  decidedBy: string | null;
  decidedAt: ISODateTime | null;
  decisionReason: string | null;
  /** When the employee cancelled it (TASK-036); null unless `status` is `cancelled`. */
  cancelledAt: ISODateTime | null;
  isDeleted: boolean;
  createdAt: ISODateTime;
}

export interface AuditLogEntry {
  id: string;
  leaveRequestId: string;
  actorId: string;
  action: AuditAction;
  occurredAt: ISODateTime;
}

// ── View models (what components receive) ───────────────────────────────────

/** Who will review a newly submitted request (option A: their approval queue, no email). */
export type Approver = { kind: 'manager'; id: string; name: string } | { kind: 'hr' };

/** Returned when a request exceeds the remaining balance — a warning, never a block (US-01 AC3). */
export interface BalanceWarning {
  leaveTypeName: string;
  /** Days this request costs. */
  requested: number;
  /** Confirmed balance minus other pending requests, before this one. */
  remaining: number;
}

export interface SubmittedLeaveRequest {
  id: string;
  leaveTypeId: string;
  startDate: ISODate;
  endDate: ISODate;
  startHalfDay: boolean;
  endHalfDay: boolean;
  days: number;
  status: 'pending';
  createdAt: ISODateTime;
}

/** `data` of a 200 from GET /api/leave-requests?scope=mine (US-02 balance context). */
export interface MyLeaveResult {
  /** One page, newest first (TASK-024): 20 unless `limit` says otherwise. */
  requests: LeaveRequestView[];
  /** Pass as `cursor` for the next (older) page; null on the last page. */
  nextCursor: string | null;
  balances: LeaveBalanceSummary[];
}

/** A request in an approval queue, with the requester's balance for the approver to weigh. */
export interface TeamRequestView extends LeaveRequestView {
  /**
   * The requester's confirmed balance for this request's leave type, before this request.
   * 0 when a tracked type has no balance row yet; `null` when the type isn't tracked (Unpaid).
   */
  balance: number | null;
  /**
   * Who else on the team is off on overlapping dates, approved or pending (TASK-042): the
   * manager's other direct reports (current staff) and the manager (`isYou`). Only on a
   * manager's pending queue; `[]` on HR's queue and on decided requests.
   */
  overlaps: TeamOverlap[];
  /** Philippine days since it was submitted (TASK-042). */
  waitingDays: number;
  /** Philippine days until it starts: 0 today, negative once started (TASK-042). */
  startsInDays: number;
}

/** A CTO credit as its owner sees it (TASK-045). */
export interface CtoCredit {
  id: string;
  days: number;
  /** Days of it still unused, after approved CTO leave is taken from the oldest credits first. */
  remaining: number;
  workedOn: ISODate;
  /** The last day it can be used: 3 months after the day worked. */
  expiresOn: ISODate;
  reason: string;
  grantedBy: { id: string; name: string };
  /** `used`: nothing left · `expired`: past its last day with days left · `active`: usable. */
  status: 'active' | 'used' | 'expired';
}

/** Someone's CTO: what they can use today, and every credit behind it (TASK-045). */
export interface CtoSummary {
  /** Unexpired, unused days — what can be taken today. */
  available: number;
  credits: CtoCredit[];
  /** The active credit that expires first, if any. */
  nextExpiry: { days: number; expiresOn: ISODate } | null;
}

/** Someone a manager or HR may credit CTO to (TASK-046): the people they review. */
export interface CtoGrantee {
  id: string;
  name: string;
}

/** `data` of a 201 from POST /api/cto-credits (TASK-046). */
export interface CtoGrantOutcome {
  creditId: string;
  userId: string;
  name: string;
  days: number;
  workedOn: ISODate;
  /** The last day it can be used: 3 months after the day worked. */
  expiresOn: ISODate;
}

export const CTO_CLAIM_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type CtoClaimStatus = (typeof CTO_CLAIM_STATUSES)[number];

/** A CTO claim (TASK-047): as its claimant sees it, and as a reviewer sees it in the queue. */
export interface CtoClaim {
  id: string;
  days: number;
  workedOn: ISODate;
  reason: string;
  status: CtoClaimStatus;
  decidedAt: ISODateTime | null;
  decisionReason: string | null;
  createdAt: ISODateTime;
  claimant: { id: string; name: string; left: boolean };
  decider: { id: string; name: string } | null;
}

/** `data` of a 200 from a CTO claim decision or cancellation (TASK-047). */
export interface CtoClaimOutcome {
  claimId: string;
  status: CtoClaimStatus;
  /** The credit an approval created; null otherwise. */
  creditId: string | null;
}

/** One row of HR's CTO record (TASK-048): a credit (granted, or from an approved claim) or a rejected claim. */
export interface CtoAuditEntry {
  id: string;
  kind: 'granted' | 'claim_approved' | 'claim_rejected';
  employee: { id: string; name: string };
  days: number;
  workedOn: ISODate;
  /** The credit's last usable day; null for a rejected claim. */
  expiresOn: ISODate | null;
  /** Why it was worked (the credit or claim's reason). */
  reason: string;
  /** Why a claim was rejected; null otherwise. */
  decisionReason: string | null;
  /** Who credited or decided it, with their current role (as the audit report, #34). */
  by: { id: string; name: string; role: Role };
  occurredAt: ISODateTime;
}

/** A page of HR's CTO record (TASK-048). */
export interface CtoAuditReport {
  entries: CtoAuditEntry[];
  total: number;
  first: number;
  nextCursor: string | null;
}

/** Your next approved leave, counted in Philippine days (TASK-044). */
export interface NextLeave {
  request: LeaveRequestView;
  /** Days until it starts: 1 tomorrow, 0 or less once it has started. */
  startsInDays: number;
  /** Days until its last day: 0 on the last day. */
  endsInDays: number;
}

/** Someone else off on overlapping dates (TASK-042). */
export interface TeamOverlap {
  requestId: string;
  userId: string;
  name: string;
  isYou: boolean;
  status: 'approved' | 'pending';
  startDate: ISODate;
  endDate: ISODate;
}

/** `data` of a 200 from GET /api/leave-requests?scope=team (the caller's approval queue). */
export interface TeamQueueResult {
  requests: TeamRequestView[];
}

/** One line of a request's own history (TASK-041): its audit log rows, oldest first. */
export interface RequestHistoryEntry {
  id: string;
  action: AuditAction;
  occurredAt: ISODateTime;
  /** The role is the actor's role today, as in the audit report (backlog #34). */
  actor: { id: string; name: string; role: Role };
}

/** One request as its own page shows it (TASK-041), with what the viewer may do there. */
export interface RequestDetails {
  request: LeaveRequestView;
  history: RequestHistoryEntry[];
  /** The viewer's own pending request (TASK-036). */
  canCancel: boolean;
  /** Pending, and in the viewer's approval queue — by the queues' own rule. */
  canReview: boolean;
  /** The requester's current manager is the viewer (not just someone who once decided it). */
  isManager: boolean;
}

/** `data` of a 200 from POST /api/leave-requests/:id/decision (TASK-014, US-03). */
export interface DecisionOutcome {
  requestId: string;
  status: 'approved' | 'rejected';
  /** The requester's balance for this leave type after the decision; `null` when untracked. */
  balance: number | null;
}

/** `data` of a 200 from POST /api/leave-requests/:id/cancel (TASK-036). */
export interface CancelOutcome {
  requestId: string;
  status: 'cancelled';
  cancelledAt: ISODateTime;
}

/** `data` of a 201 from POST /api/leave-requests. */
export interface SubmitLeaveRequestResult {
  request: SubmittedLeaveRequest;
  approver: Approver;
  warning: BalanceWarning | null;
}

export interface LeaveBalanceSummary {
  leaveType: LeaveType;
  /** Confirmed balance in days; `null` when the leave type does not track a balance. */
  confirmed: number | null;
  /** Days requested in still-pending requests — shown separately, never deducted (US-02 AC2). */
  pending: number;
  /** When the balance last changed through accrual; `null` when untracked. */
  asOf: ISODateTime | null;
  /** CTO (credited): the active credit that expires first, if any (TASK-045). */
  nextExpiry?: { days: number; expiresOn: ISODate } | null;
}

export interface LeaveRequestView extends LeaveRequest {
  /** `left`: the requester is no longer on the staff list (TASK-020); their requests stay. */
  requester: Pick<User, 'id' | 'name' | 'email'> & { left?: boolean };
  leaveType: LeaveType;
  /** Days the request costs: calendar days, weekends included, minus half days. */
  days: number;
  decider: Pick<User, 'id' | 'name'> | null;
}

export interface AuditEntryView extends AuditLogEntry {
  /** `role` is the actor's current role, not necessarily their role when they acted. */
  actor: Pick<User, 'id' | 'name' | 'role'>;
  employee: Pick<User, 'id' | 'name'>;
  /** The request as it stands now — its status and decision (US-05 AC1). */
  request: Pick<
    LeaveRequest,
    'id' | 'startDate' | 'endDate' | 'status' | 'decidedBy' | 'decidedAt'
  > & {
    leaveType: LeaveType;
    decider: Pick<User, 'id' | 'name'> | null;
  };
}

/** The HR audit report (TASK-015): newest first, capped, soft-deleted requests excluded. */
export interface AuditReport {
  /** One page (100), newest first (TASK-024). */
  entries: AuditEntryView[];
  /** Entries matching the filters, on every page. */
  total: number;
  /** The position of this page's first entry among them, from 1 (0 when there are none). */
  first: number;
  /** Pass as `cursor` for the next (older) page; null on the last page. */
  nextCursor: string | null;
  /** Soft-deleted requests that match the filters: kept on record, left out of the report. */
  retainedDeleted: number;
}

/** `data` of a 200 from GET /api/audit/:userId. */
export interface AuditReportResult extends AuditReport {
  employee: Pick<User, 'id' | 'name'>;
}

/** The HR dashboard's organisation panel. Counts exclude soft-deleted requests. */
export interface OrgStats {
  headcount: number;
  /** Pending requests across every team — not only HR's own queue. */
  pending: number;
  /** Requests decided in the current month, in Manila (TASK-038). */
  decidedThisMonth: number;
  auditEntries: number;
}

export interface PolicyRow {
  user: Pick<User, 'id' | 'name' | 'email' | 'role'>;
  managerName: string | null;
  /** Monthly accrual keyed by leave type id; `null` = no policy for that type. */
  accruals: Record<string, number | null>;
}

/** One change to a monthly accrual rate (TASK-022): kept forever. */
export interface PolicyChange {
  id: string;
  changedAt: ISODateTime;
  employee: Pick<User, 'id' | 'name'>;
  leaveTypeName: string;
  /** `null` when the person had no rate for that type before. */
  oldRate: number | null;
  newRate: number;
  changedBy: Pick<User, 'id' | 'name'>;
  /** `edit`: HR on the policies page; `import`: a new person's default from the staff import. */
  source: 'edit' | 'import';
}

export const ROLE_LABELS: Record<Role, string> = {
  employee: 'Employee',
  manager: 'Manager',
  hr_admin: 'HR Admin',
};

export const STATUS_LABELS: Record<LeaveStatus, string> = {
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  submitted: 'Submitted',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};

// ── Staff import (TASK-020) ──────────────────────────────────────────────────

export type StaffColumn = 'name' | 'email' | 'role' | 'manager_email';

/** A problem on one row of the staff file; `line` is the spreadsheet row (header = 1). */
export interface RowError {
  line: number;
  column: StaffColumn | null;
  message: string;
}

export interface PersonRef {
  name: string;
  email: string;
}

export interface StaffChange extends PersonRef {
  changes: string[];
}

export type StaffImportPreview =
  | { valid: false; fileErrors: string[]; rowErrors: RowError[] }
  | {
      valid: true;
      added: PersonRef[];
      updated: StaffChange[];
      reactivated: StaffChange[];
      leaving: PersonRef[];
      unchanged: number;
      fingerprint: string;
    };

export interface StaffImportResult {
  added: number;
  updated: number;
  reactivated: number;
  deactivated: number;
}

/** One accrual run's outcome (TASK-017, lib/data/accrual.ts). */
export interface AccrualResult {
  /**
   * First day of the month this run is for (UTC). The job runs at 00:05 UTC — 08:05 in Manila —
   * so the UTC month and the staff's month always agree (TASK-038).
   */
  period: ISODate;
  /** `false` when the month was already accrued — the run changed nothing (AC2). */
  accrued: boolean;
  /** Balance rows this month's accrual changed (not counting caught-up months). */
  balancesUpdated: number;
  /** Missed months this run accrued first, oldest first (#38, TASK-023). Usually empty. */
  caughtUp: ISODate[];
}

/** HR's preview of an early accrual (TASK-052): one person's one leave type. */
export interface AccrualPreviewRow {
  userId: string;
  name: string;
  leaveType: string;
  /** The balance now (0 if there's no balance row yet), the monthly rate, and after the run. */
  now: number;
  rate: number;
  after: number;
}

/** What a run for `period` would add, written nowhere (TASK-052). */
export interface AccrualPreview {
  period: ISODate;
  /** Already accrued: a run would change nothing. */
  claimed: boolean;
  /** Missed months a run would accrue first (#38), oldest first — counted in `after`. */
  catchUp: ISODate[];
  /** More missed months than a run will catch up (MAX_CATCH_UP_MONTHS): a run would refuse. */
  tooFarBehind: boolean;
  rows: AccrualPreviewRow[];
  /** More rows than the preview returns: the list is cut off. */
  truncated: boolean;
}
