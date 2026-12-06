import { z } from 'zod';

// In the browser, zod 4 probes once for `new Function` to compile faster validators. Our CSP
// allows no eval (TASK-029), so the probe fails — harmlessly, but every page with a form would log
// a CSP violation. `jitless` skips the probe. Every schema a client component uses imports this
// module, so it runs before the first parse. The server keeps the compiled validators.
if (typeof window !== 'undefined') z.config({ jitless: true });

/**
 * Request bodies accept only the fields they define (TASK-028, OWASP API3 — no "mass
 * assignment"): anything else is a 400 naming the field, not silently dropped. Query strings
 * still ignore unknown parameters (a URL may carry tracking or old parameters).
 */
export function bodyObject<Shape extends z.core.$ZodLooseShape>(shape: Shape) {
  return z.strictObject(shape, {
    error: (issue) =>
      issue.code === 'unrecognized_keys'
        ? `Unknown field${issue.keys.length > 1 ? 's' : ''}: ${issue.keys.join(', ')}`
        : undefined,
  });
}

/**
 * Free text a person types (reasons): no control characters except tab and line breaks. Postgres
 * text can't hold a NUL at all — without this it would be a 500 from the database instead of a
 * 400 here (TASK-028) — and the others are never meant.
 */
export const NO_CONTROL_CHARACTERS = /^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/;
export const CONTROL_CHARACTER_MESSAGE = 'Remove the special characters from this text';
