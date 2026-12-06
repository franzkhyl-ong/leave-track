/** Error codes used in every `{ success: false, error: { code, message } }` response. */
export const ERROR_STATUS = {
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  /** The route exists but not with this method (TASK-028); sent with Allow. */
  METHOD_NOT_ALLOWED: 405,
  CONFLICT: 409,
  /** The body is over the route's size cap (TASK-028). */
  PAYLOAD_TOO_LARGE: 413,
  /** Too many requests from this user (TASK-027); sent with Retry-After. */
  RATE_LIMITED: 429,
  INTERNAL: 500,
  SERVICE_UNAVAILABLE: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

/**
 * Throw from route handlers / services for expected failures. `withErrorHandling`
 * maps it to the standard error response. `message` is shown to clients — keep it safe.
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  /** For RATE_LIMITED: when to try again, sent as the Retry-After header. */
  readonly retryAfterSeconds?: number;

  constructor(
    code: ErrorCode,
    message: string,
    options?: { cause?: unknown; retryAfterSeconds?: number },
  ) {
    super(message, options);
    this.name = 'AppError';
    this.code = code;
    if (options?.retryAfterSeconds !== undefined) {
      this.retryAfterSeconds = Math.max(1, Math.ceil(options.retryAfterSeconds));
    }
  }

  get status(): number {
    return ERROR_STATUS[this.code];
  }
}
