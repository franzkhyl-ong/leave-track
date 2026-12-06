import { z } from 'zod';
import {
  bodyObject,
  CONTROL_CHARACTER_MESSAGE,
  NO_CONTROL_CHARACTERS,
} from '@/lib/validation/strict';

/**
 * POST /api/leave-requests/:id/decision (TASK-014, US-03). Shared by the route handler
 * and the approval UI. The approver always comes from the session, never from this body.
 */

export const REJECTION_REASON_MAX = 500;

export const requestIdSchema = z.uuid({ error: 'Unknown leave request' });

export const decisionSchema = z.discriminatedUnion(
  'decision',
  [
    bodyObject({ decision: z.literal('approve') }),
    bodyObject({
      decision: z.literal('reject'),
      reason: z
        .string({ error: 'Add a reason so the employee knows why' })
        .trim()
        .min(1, 'Add a reason so the employee knows why')
        .max(REJECTION_REASON_MAX, `Keep the reason under ${REJECTION_REASON_MAX} characters`)
        .regex(NO_CONTROL_CHARACTERS, CONTROL_CHARACTER_MESSAGE),
    }),
  ],
  { error: 'Choose a decision: approve or reject' },
);

export type DecisionPayload = z.input<typeof decisionSchema>;
export type DecisionInput = z.output<typeof decisionSchema>;
