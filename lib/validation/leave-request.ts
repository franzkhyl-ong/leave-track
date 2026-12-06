import { z } from 'zod';
import { cursorSchema, MY_REQUESTS_PAGE_SIZE, pageSizeSchema } from '@/lib/validation/pagination';
import { LEAVE_STATUSES } from '@/lib/types/domain';
import { countLeaveDays } from '@/lib/utils/dates';
import { isoDate } from '@/lib/validation/iso-date';
import {
  bodyObject,
  CONTROL_CHARACTER_MESSAGE,
  NO_CONTROL_CHARACTERS,
} from '@/lib/validation/strict';

/** Longest single request, in calendar days — a sanity bound on input, not a leave policy. */
export const MAX_REQUEST_DAYS = 365;

/**
 * Leave request input — shared by the form (inline errors) and
 * POST /api/leave-requests (server-side validation, US-01 AC2).
 *
 * Past dates are allowed on purpose: employees file sick days after the fact,
 * and the manager still approves or rejects every request.
 */
export const leaveRequestSchema = bodyObject({
  leaveTypeId: z.uuid({ error: 'Choose a leave type' }),
  startDate: isoDate('Enter a start date'),
  endDate: isoDate('Enter an end date'),
  startHalfDay: z.boolean().default(false),
  endHalfDay: z.boolean().default(false),
  reason: z
    .string()
    .trim()
    .min(1, 'Add a short reason')
    .max(500, 'Keep the reason under 500 characters')
    .regex(NO_CONTROL_CHARACTERS, CONTROL_CHARACTER_MESSAGE),
})
  .refine((value) => value.endDate >= value.startDate, {
    path: ['endDate'],
    message: 'End date can’t be before the start date',
  })
  .refine(
    (value) => !(value.startDate === value.endDate && value.startHalfDay && value.endHalfDay),
    { path: ['startHalfDay'], message: 'A single day can be a morning or an afternoon, not both' },
  )
  .refine((value) => countLeaveDays(value.startDate, value.endDate) <= MAX_REQUEST_DAYS, {
    path: ['endDate'],
    message: `A request can cover at most ${MAX_REQUEST_DAYS} days`,
  });

/** What callers send (half-day flags optional). */
export type LeaveRequestPayload = z.input<typeof leaveRequestSchema>;
/** What the schema returns (half-day flags resolved). */
export type LeaveRequestInput = z.output<typeof leaveRequestSchema>;
export type LeaveRequestField = keyof LeaveRequestInput;

/**
 * GET /api/leave-requests query.
 * - `scope=mine[&status=…][&cursor=…][&limit=…]` — the caller's own requests, a page at a time
 *   (TASK-024), and balances (TASK-012).
 * - `scope=team[&view=pending|decided]` — the caller's approval queue (TASK-013).
 */
export const leaveRequestsQuerySchema = z.discriminatedUnion(
  'scope',
  [
    z.object({
      scope: z.literal('mine'),
      status: z
        .enum(LEAVE_STATUSES, { error: 'status must be pending, approved or rejected' })
        .optional(),
      // Pages (TASK-024): `cursor` is the previous response's nextCursor.
      cursor: cursorSchema.optional(),
      limit: pageSizeSchema(MY_REQUESTS_PAGE_SIZE),
    }),
    z.object({
      scope: z.literal('team'),
      view: z
        .enum(['pending', 'decided'], { error: 'view must be pending or decided' })
        .default('pending'),
    }),
  ],
  { error: 'Unsupported scope. Use scope=mine or scope=team.' },
);
