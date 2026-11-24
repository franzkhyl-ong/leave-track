import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * Database integration suite (needs TEST_DATABASE_URL). Kept separate from
 * `npm test` so unit tests never require Postgres.
 */
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./', import.meta.url)) },
  },
  test: {
    environment: 'node',
    include: ['tests/db/**/*.db.test.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: { LOG_LEVEL: 'silent' },
  },
});
