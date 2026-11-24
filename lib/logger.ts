import pino from 'pino';
import { getEnv } from '@/lib/env';

/**
 * Structured JSON logger. Use this everywhere on the server instead of console.*.
 * Child loggers: `logger.child({ module: 'accrual' })`.
 */
export const logger = pino({
  level: getEnv().LOG_LEVEL,
  base: { app: 'leave-track', env: getEnv().APP_ENV },
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: {
    level: (label) => ({ level: label }),
  },
  redact: {
    paths: [
      'req.headers.cookie',
      'req.headers.authorization',
      'headers.cookie',
      'headers.authorization',
      '*.password',
      '*.email',
      'email',
      'password',
      'token',
    ],
    censor: '[redacted]',
  },
});

export type Logger = typeof logger;
