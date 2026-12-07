import { z } from 'zod';
import { isoDate } from '@/lib/validation/iso-date';
import {
  bodyObject,
  CONTROL_CHARACTER_MESSAGE,
  NO_CONTROL_CHARACTERS,
} from '@/lib/validation/strict';

/**
 * CTO credit input (TASK-046), shared by the grant dialog and POST /api/cto-credits. The owner's
 * rules: at least half a day, in half-day steps (the database checks the same, up to 10). Whether
 * the day worked is too old or still to come depends on Manila's today, so lib/data/cto.ts checks it.
 */
export const CTO_MAX_DAYS = 10;

export const ctoGrantSchema = bodyObject({
  userId: z.uuid({ error: 'Choose who worked extra' }),
  days: z
    .number({ error: 'Choose how many days to credit' })
    .min(0.5, 'Credit at least half a day')
    .max(CTO_MAX_DAYS, `Credit at most ${CTO_MAX_DAYS} days at once`)
    .refine((days) => Number.isInteger(days * 2), 'Credit whole or half days, like 0.5 or 1.5'),
  workedOn: isoDate('Enter the day they worked'),
  reason: z
    .string()
    .trim()
    .min(1, 'Say what the extra work was')
    .max(500, 'Keep the reason under 500 characters')
    .regex(NO_CONTROL_CHARACTERS, CONTROL_CHARACTER_MESSAGE),
});

export type CtoGrantInput = z.output<typeof ctoGrantSchema>;

/** An employee's claim (TASK-047): the grant without `userId` — who claims is the session. */
export const ctoClaimSchema = ctoGrantSchema.omit({ userId: true });

export type CtoClaimInput = z.output<typeof ctoClaimSchema>;

/** A claim's id in a URL (TASK-047). */
export const claimIdSchema = z.uuid({ error: 'Unknown CTO claim' });
