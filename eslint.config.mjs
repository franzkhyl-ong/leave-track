import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Use lib/logger.ts (pino) — never console.* in application code.
      'no-console': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
    },
  },
  {
    // No unsafe SQL in the app (TASK-028, AGENTS.md): only tagged-template parameters —
    // sql`… ${value}` — never `.unsafe()` or a query built as a string. Tests and the load-test
    // tooling apply migrations with unsafe(), so they are outside this rule.
    files: ['app/**/*.{ts,tsx}', 'lib/**/*.{ts,tsx}', 'proxy.ts', 'instrumentation.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.type='MemberExpression'][callee.property.name='unsafe']",
          message:
            'No .unsafe() SQL in app code: use tagged-template parameters (sql`… ${value}`). See AGENTS.md.',
        },
        {
          selector:
            "CallExpression[callee.name=/^(sql|tx)$/] > :matches(TemplateLiteral, BinaryExpression[operator='+'])",
          message:
            'Don’t build SQL as a string: use tagged-template parameters (sql`… ${value}`). See AGENTS.md.',
        },
      ],
    },
  },
  globalIgnores([
    '.next/**',
    'out/**',
    'build/**',
    'coverage/**',
    'next-env.d.ts',
    'supabase/.temp/**',
  ]),
]);
