import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./', import.meta.url)) },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
    // Database suite runs separately: npm run test:db (vitest.db.config.mts).
    exclude: [...configDefaults.exclude, 'tests/db/**'],
    env: { LOG_LEVEL: 'silent' },
    restoreMocks: true,
  },
});
