import { z } from 'zod';

/**
 * Audit report filters (TASK-015, US-05) — shared by /audit (URL search params) and
 * GET /api/audit/:userId. `from` / `to` are UTC calendar days, both ends included.
 */
export const auditQuerySchema = z
  .object({
    userId: z.uuid({ error: 'Choose an employee from the list' }).optional(),
    from: z.iso.date({ error: 'Enter the start date as YYYY-MM-DD' }).optional(),
    to: z.iso.date({ error: 'Enter the end date as YYYY-MM-DD' }).optional(),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    path: ['to'],
    message: 'The start date must be on or before the end date',
  });

export type AuditQuery = z.output<typeof auditQuerySchema>;
