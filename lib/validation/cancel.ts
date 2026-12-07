import { bodyObject } from '@/lib/validation/strict';

/**
 * POST /api/leave-requests/:id/cancel (TASK-036): the body is an empty JSON object. Who cancels
 * comes from the session and which request from the URL — never from the body, so any field in
 * it is refused (400).
 */
export const cancelSchema = bodyObject({});
