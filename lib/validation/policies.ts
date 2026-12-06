import { z } from 'zod';
import { bodyObject } from '@/lib/validation/strict';

/**
 * PUT /api/policies (TASK-022). Shared by the route handler and the policy editor. Who made the
 * change always comes from the session, never from this body.
 */

/** Days a month. 5 a month is 60 a year — beyond that it's a typo ("125" for "1.25"). */
export const RATE_MAX = 5;
export const MAX_CHANGES = 1000;

/** Two decimal places at most (the column is numeric(5,2)). */
const hasTwoDecimals = (value: number) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6;

export const rateSchema = z
  .number({ error: 'Enter a number of days, like 1.25' })
  .min(0, 'A rate can’t be negative')
  .max(RATE_MAX, `A rate can be at most ${RATE_MAX} days a month`)
  .refine(hasTwoDecimals, 'Use at most two decimal places, like 1.25');

export const policyChangeSchema = bodyObject({
  userId: z.uuid({ error: 'Choose an employee from the list' }),
  leaveTypeId: z.uuid({ error: 'Choose a leave type' }),
  rate: rateSchema,
  /** The rate the editor showed (`null` = none). A different stored rate means someone else changed it. */
  expected: rateSchema.nullable(),
});

export const policyUpdateSchema = bodyObject({
  changes: z
    .array(policyChangeSchema, { error: 'Send the changes as a list' })
    .min(1, 'Choose at least one rate to change')
    .max(MAX_CHANGES, `Change at most ${MAX_CHANGES} rates at a time`),
});

export type PolicyChangeInput = z.output<typeof policyChangeSchema>;
export type PolicyUpdateInput = z.output<typeof policyUpdateSchema>;
