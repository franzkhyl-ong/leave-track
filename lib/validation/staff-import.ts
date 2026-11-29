import { z } from 'zod';

/** The non-file fields of POST /api/staff/import (TASK-020). */
export const staffImportSchema = z.discriminatedUnion(
  'mode',
  [
    z.object({ mode: z.literal('preview') }),
    z.object({
      mode: z.literal('apply'),
      fingerprint: z
        .string({ error: 'Preview the file before importing it' })
        .regex(/^[0-9a-f]{64}$/, { error: 'Preview the file before importing it' }),
    }),
  ],
  { error: 'Choose preview or apply' },
);

export type StaffImportInput = z.infer<typeof staffImportSchema>;
