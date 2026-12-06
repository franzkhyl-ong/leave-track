import { z } from 'zod';
import { REPORT_LIMITS } from '@/lib/monitoring/browser';
import {
  bodyObject,
  CONTROL_CHARACTER_MESSAGE,
  NO_CONTROL_CHARACTERS,
} from '@/lib/validation/strict';

/**
 * POST /api/client-errors (TASK-032): exactly what lib/monitoring/browser.ts sends, and nothing
 * else — unknown fields are a 400 (TASK-028), and every field has a maximum.
 */

const text = (max: number) =>
  z.string().max(max).regex(NO_CONTROL_CHARACTERS, CONTROL_CHARACTER_MESSAGE);

export const clientErrorSchema = bodyObject({
  kind: z.enum(['boundary', 'uncaught', 'rejection']),
  type: text(REPORT_LIMITS.type).min(1),
  message: text(REPORT_LIMITS.message),
  stack: text(REPORT_LIMITS.stack).optional(),
  path: text(REPORT_LIMITS.path).startsWith('/'),
  digest: text(REPORT_LIMITS.digest).optional(),
});

export type ClientErrorInput = z.output<typeof clientErrorSchema>;
