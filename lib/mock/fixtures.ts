import {
  type AccrualRun,
  type AuditLogEntry,
  type LeaveBalance,
  type LeavePolicy,
  type LeaveRequest,
  type LeaveType,
  type User,
} from '@/lib/types/domain';

/**
 * Day 0 mock data. IDs and values mirror supabase/seed.sql exactly so Day 1
 * can swap these selectors for real queries without changing any page.
 *
 * Org shape (exercises US-04 AC1): Daniel manages exactly 5 employees;
 * Sofia manages 2. Sofia's team must never appear in Daniel's queue.
 */

const uid = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
const id = (prefix: number, n: number) =>
  `${prefix}0000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;

export const USER_IDS = {
  priya: uid(1),
  daniel: uid(2),
  sofia: uid(3),
  maya: uid(11),
  liam: uid(12),
  aisha: uid(13),
  tomas: uid(14),
  hannah: uid(15),
  noah: uid(16),
  grace: uid(17),
} as const;

export const users: User[] = [
  {
    id: USER_IDS.priya,
    name: 'Priya Raman',
    email: 'priya.raman@example.com',
    role: 'hr_admin',
    managerId: null,
  },
  {
    id: USER_IDS.daniel,
    name: 'Daniel Okafor',
    email: 'daniel.okafor@example.com',
    role: 'manager',
    managerId: null,
  },
  {
    id: USER_IDS.sofia,
    name: 'Sofia Lindqvist',
    email: 'sofia.lindqvist@example.com',
    role: 'manager',
    managerId: null,
  },
  {
    id: USER_IDS.maya,
    name: 'Maya Santos',
    email: 'maya.santos@example.com',
    role: 'employee',
    managerId: USER_IDS.daniel,
  },
  {
    id: USER_IDS.liam,
    name: 'Liam Chen',
    email: 'liam.chen@example.com',
    role: 'employee',
    managerId: USER_IDS.daniel,
  },
  {
    id: USER_IDS.aisha,
    name: 'Aisha Bello',
    email: 'aisha.bello@example.com',
    role: 'employee',
    managerId: USER_IDS.daniel,
  },
  {
    id: USER_IDS.tomas,
    name: 'Tomás Rivera',
    email: 'tomas.rivera@example.com',
    role: 'employee',
    managerId: USER_IDS.daniel,
  },
  {
    id: USER_IDS.hannah,
    name: 'Hannah Kim',
    email: 'hannah.kim@example.com',
    role: 'employee',
    managerId: USER_IDS.daniel,
  },
  {
    id: USER_IDS.noah,
    name: 'Noah Fischer',
    email: 'noah.fischer@example.com',
    role: 'employee',
    managerId: USER_IDS.sofia,
  },
  {
    id: USER_IDS.grace,
    name: 'Grace Mensah',
    email: 'grace.mensah@example.com',
    role: 'employee',
    managerId: USER_IDS.sofia,
  },
];

/** The mock user each Day 0 role signs in as. */
export const MOCK_USER_BY_ROLE = {
  employee: USER_IDS.maya,
  manager: USER_IDS.daniel,
  hr_admin: USER_IDS.priya,
} as const;

export const LEAVE_TYPE_IDS = {
  vacation: id(1, 1),
  sick: id(1, 2),
  unpaid: id(1, 3),
  /** Compensatory time off: earned as credits, never accrued (TASK-045). */
  cto: id(1, 4),
} as const;

export const leaveTypes: LeaveType[] = [
  { id: LEAVE_TYPE_IDS.vacation, name: 'Vacation', tracksBalance: true },
  { id: LEAVE_TYPE_IDS.sick, name: 'Sick', tracksBalance: true },
  { id: LEAVE_TYPE_IDS.unpaid, name: 'Unpaid', tracksBalance: false },
  { id: LEAVE_TYPE_IDS.cto, name: 'CTO', tracksBalance: false, credited: true },
];

/** Every user: Vacation 1.25/month, Sick 0.83/month. Unpaid has no policy (US-08 AC2). */
export const leavePolicies: LeavePolicy[] = users.flatMap((user, index) => [
  {
    id: id(2, index * 2 + 1),
    userId: user.id,
    leaveTypeId: LEAVE_TYPE_IDS.vacation,
    accrualPerMonth: 1.25,
  },
  {
    id: id(2, index * 2 + 2),
    userId: user.id,
    leaveTypeId: LEAVE_TYPE_IDS.sick,
    accrualPerMonth: 0.83,
  },
]);

export const LAST_ACCRUAL_AT = '2026-11-01T02:00:00Z';

/**
 * The ledger row behind LAST_ACCRUAL_AT: November 2026 is already accrued, so running the job
 * this month against seeded data is a no-op instead of a second November accrual.
 */
export const accrualRuns: AccrualRun[] = [
  {
    period: '2026-11-01',
    ranAt: LAST_ACCRUAL_AT,
    balancesUpdated: leavePolicies.filter(
      (policy) => leaveTypes.find((type) => type.id === policy.leaveTypeId)?.tracksBalance,
    ).length,
  },
];

const balanceSeed: Record<string, [vacation: number, sick: number]> = {
  [USER_IDS.priya]: [14.5, 8.3],
  [USER_IDS.daniel]: [11.25, 9.13],
  [USER_IDS.sofia]: [16, 7.47],
  [USER_IDS.maya]: [3, 6.64],
  [USER_IDS.liam]: [9.75, 8.3],
  [USER_IDS.aisha]: [12.5, 4.98],
  [USER_IDS.tomas]: [6.25, 9.13],
  [USER_IDS.hannah]: [1.5, 2.49],
  [USER_IDS.noah]: [10, 8.3],
  [USER_IDS.grace]: [7.75, 5.81],
};

export const leaveBalances: LeaveBalance[] = users.flatMap((user, index) => {
  const [vacation, sick] = balanceSeed[user.id] ?? [0, 0];
  return [
    {
      id: id(3, index * 2 + 1),
      userId: user.id,
      leaveTypeId: LEAVE_TYPE_IDS.vacation,
      balance: vacation,
      updatedAt: LAST_ACCRUAL_AT,
    },
    {
      id: id(3, index * 2 + 2),
      userId: user.id,
      leaveTypeId: LEAVE_TYPE_IDS.sick,
      balance: sick,
      updatedAt: LAST_ACCRUAL_AT,
    },
  ];
});

const request = (
  n: number,
  fields: Omit<
    LeaveRequest,
    | 'id'
    | 'isDeleted'
    | 'decidedBy'
    | 'decidedAt'
    | 'decisionReason'
    | 'cancelledAt'
    | 'startHalfDay'
    | 'endHalfDay'
  > &
    Partial<
      Pick<
        LeaveRequest,
        | 'decidedBy'
        | 'decidedAt'
        | 'decisionReason'
        | 'cancelledAt'
        | 'isDeleted'
        | 'startHalfDay'
        | 'endHalfDay'
      >
    >,
): LeaveRequest => ({
  id: id(4, n),
  startHalfDay: false,
  endHalfDay: false,
  decidedBy: null,
  decidedAt: null,
  decisionReason: null,
  cancelledAt: null,
  isDeleted: false,
  ...fields,
});

export const leaveRequests: LeaveRequest[] = [
  request(1, {
    userId: USER_IDS.maya,
    leaveTypeId: LEAVE_TYPE_IDS.vacation,
    startDate: '2026-12-21',
    endDate: '2026-12-24',
    reason: 'Family holiday',
    status: 'pending',
    createdAt: '2026-11-18T09:12:00Z',
  }),
  request(2, {
    userId: USER_IDS.maya,
    leaveTypeId: LEAVE_TYPE_IDS.sick,
    startDate: '2026-10-06',
    endDate: '2026-10-07',
    reason: 'Flu',
    status: 'approved',
    decidedBy: USER_IDS.daniel,
    decidedAt: '2026-10-08T08:30:00Z',
    createdAt: '2026-10-08T07:55:00Z',
  }),
  request(3, {
    userId: USER_IDS.maya,
    leaveTypeId: LEAVE_TYPE_IDS.vacation,
    startDate: '2026-08-10',
    endDate: '2026-08-14',
    reason: 'Summer trip',
    status: 'approved',
    decidedBy: USER_IDS.daniel,
    decidedAt: '2026-07-02T14:05:00Z',
    createdAt: '2026-07-01T10:20:00Z',
  }),
  request(4, {
    userId: USER_IDS.maya,
    leaveTypeId: LEAVE_TYPE_IDS.unpaid,
    startDate: '2026-09-30',
    endDate: '2026-09-30',
    reason: 'Moving house',
    status: 'rejected',
    decidedBy: USER_IDS.daniel,
    decidedAt: '2026-09-21T11:40:00Z',
    decisionReason: 'Overlaps quarter-end close — can we move it a week?',
    createdAt: '2026-09-20T16:02:00Z',
  }),
  request(5, {
    userId: USER_IDS.liam,
    leaveTypeId: LEAVE_TYPE_IDS.vacation,
    startDate: '2026-12-01',
    endDate: '2026-12-03',
    reason: 'Wedding anniversary',
    status: 'pending',
    createdAt: '2026-11-20T12:44:00Z',
  }),
  request(6, {
    userId: USER_IDS.aisha,
    leaveTypeId: LEAVE_TYPE_IDS.sick,
    startDate: '2026-11-24',
    endDate: '2026-11-25',
    reason: 'Medical appointment and recovery',
    status: 'approved',
    decidedBy: USER_IDS.daniel,
    decidedAt: '2026-11-23T17:10:00Z',
    createdAt: '2026-11-23T15:31:00Z',
  }),
  request(7, {
    userId: USER_IDS.tomas,
    leaveTypeId: LEAVE_TYPE_IDS.vacation,
    startDate: '2026-11-26',
    endDate: '2026-11-27',
    reason: 'Long weekend',
    status: 'pending',
    createdAt: '2026-11-21T08:05:00Z',
  }),
  request(8, {
    userId: USER_IDS.hannah,
    leaveTypeId: LEAVE_TYPE_IDS.unpaid,
    startDate: '2027-01-04',
    endDate: '2027-01-08',
    reason: 'Extended family visit abroad',
    status: 'pending',
    createdAt: '2026-11-22T19:48:00Z',
  }),
  request(9, {
    userId: USER_IDS.noah,
    leaveTypeId: LEAVE_TYPE_IDS.vacation,
    startDate: '2026-12-14',
    endDate: '2026-12-18',
    reason: 'Ski trip',
    status: 'pending',
    createdAt: '2026-11-19T10:00:00Z',
  }),
  request(10, {
    userId: USER_IDS.grace,
    leaveTypeId: LEAVE_TYPE_IDS.sick,
    startDate: '2026-11-02',
    endDate: '2026-11-02',
    reason: 'Migraine',
    status: 'approved',
    decidedBy: USER_IDS.sofia,
    decidedAt: '2026-11-02T09:15:00Z',
    createdAt: '2026-11-02T07:40:00Z',
  }),
  request(11, {
    userId: USER_IDS.liam,
    leaveTypeId: LEAVE_TYPE_IDS.vacation,
    startDate: '2026-06-15',
    endDate: '2026-06-19',
    reason: 'Duplicate of an earlier request',
    status: 'pending',
    isDeleted: true,
    createdAt: '2026-05-30T09:00:00Z',
  }),
  // Withdrawn by Grace while pending (TASK-036): a status with its own audit row, never deleted.
  request(12, {
    userId: USER_IDS.grace,
    leaveTypeId: LEAVE_TYPE_IDS.vacation,
    startDate: '2027-02-08',
    endDate: '2027-02-10',
    reason: 'Trip — plans changed',
    status: 'cancelled',
    cancelledAt: '2026-11-26T01:30:00Z',
    createdAt: '2026-11-25T03:00:00Z',
  }),
];

/** One `submitted` entry per request, plus the decision (or cancellation) entry. */
/** Fixture requests that tests open by id (TASK-041). The ids are request(n)'s. */
export const REQUEST_IDS = {
  mayaPendingVacation: id(4, 1),
  mayaApprovedSick: id(4, 2),
  mayaRejectedUnpaid: id(4, 4),
  liamPendingVacation: id(4, 5),
} as const;

/**
 * CTO credits (TASK-045): Maya's, credited by Daniel — one with months left and one that runs out
 * on 20 Dec 2026, so the balance page shows an expiry. Expiry is generated by the database:
 * 3 months after the day worked.
 */
export const ctoCredits: Array<{
  id: string;
  userId: string;
  days: number;
  workedOn: string;
  reason: string;
  grantedBy: string;
  createdAt: string;
}> = [
  {
    id: id(9, 1),
    userId: USER_IDS.maya,
    days: 0.5,
    workedOn: '2026-09-20',
    reason: 'Saturday morning release support',
    grantedBy: USER_IDS.daniel,
    createdAt: '2026-09-21T02:00:00Z',
  },
  {
    id: id(9, 2),
    userId: USER_IDS.maya,
    days: 1,
    workedOn: '2026-11-30',
    reason: 'Worked the Bonifacio Day holiday for the year-end close',
    grantedBy: USER_IDS.daniel,
    createdAt: '2026-12-01T01:30:00Z',
  },
];

export const auditLog: AuditLogEntry[] = leaveRequests.flatMap((req, index) => {
  const entries: AuditLogEntry[] = [
    {
      id: id(5, index * 2 + 1),
      leaveRequestId: req.id,
      actorId: req.userId,
      action: 'submitted',
      occurredAt: req.createdAt,
    },
  ];
  if (req.status !== 'pending' && req.decidedBy && req.decidedAt) {
    entries.push({
      id: id(5, index * 2 + 2),
      leaveRequestId: req.id,
      actorId: req.decidedBy,
      action: req.status,
      occurredAt: req.decidedAt,
    });
  }
  if (req.status === 'cancelled' && req.cancelledAt) {
    // Only the requester cancels (guard_decision).
    entries.push({
      id: id(5, index * 2 + 2),
      leaveRequestId: req.id,
      actorId: req.userId,
      action: 'cancelled',
      occurredAt: req.cancelledAt,
    });
  }
  return entries;
});
