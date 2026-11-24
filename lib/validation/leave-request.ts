import { z } from 'zod';

/**
 * Leave request input — shared by the form (inline errors) and, from Day 1,
 * POST /api/leave-requests (server-side validation, US-01 AC2).
 */
export const leaveRequestSchema = z
  .object({
    leaveTypeId: z.string().min(1, 'Choose a leave type'),
    startDate: z.iso.date({ error: 'Enter a start date' }),
    endDate: z.iso.date({ error: 'Enter an end date' }),
    reason: z
      .string()
      .trim()
      .min(1, 'Add a short reason')
      .max(500, 'Keep the reason under 500 characters'),
  })
  .refine((value) => value.endDate >= value.startDate, {
    path: ['endDate'],
    message: 'End date can’t be before the start date',
  });

export type LeaveRequestInput = z.infer<typeof leaveRequestSchema>;
export type LeaveRequestField = keyof LeaveRequestInput;
