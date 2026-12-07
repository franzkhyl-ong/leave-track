import { z } from 'zod';
import { isoDate } from '@/lib/validation/iso-date';

/**
 * Audit report filters (TASK-015, US-05) — shared by /audit (URL search params) and
 * GET /api/audit/:userId. `from` / `to` are Philippine calendar days (Asia/Manila, TASK-038), both
 * ends included.
 */
export const auditQuerySchema = z
  .object({
    userId: z.uuid({ error: 'Choose an employee from the list' }).optional(),
    from: isoDate('Enter the start date as YYYY-MM-DD').optional(),
    to: isoDate('Enter the end date as YYYY-MM-DD').optional(),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    path: ['to'],
    message: 'The start date must be on or before the end date',
  });

export type AuditQuery = z.output<typeof auditQuerySchema>;
