// @vitest-environment node
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

/**
 * TASK-028 AC2 — the lint rule that keeps SQL parameterised in app code really fires: these
 * snippets are linted as if they were files in lib/, with the project's own ESLint config.
 */

const eslint = new ESLint({ cwd: process.cwd() });

async function sqlMessages(code: string, filePath = 'lib/data/example.ts') {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? [])
    .filter((message) => message.ruleId === 'no-restricted-syntax')
    .map((message) => message.message);
}

const header = `import type postgres from 'postgres';\ndeclare const sql: postgres.Sql;\ndeclare const tx: postgres.TransactionSql;\ndeclare const name: string;\n`;

describe('no unsafe SQL in app code', () => {
  it.each([
    ['sql.unsafe()', "export const q = sql.unsafe(`select * from users where name = '${name}'`);"],
    ['tx.unsafe()', 'export const q = tx.unsafe("delete from users");'],
    ['sql() with a template string', 'export const q = sql(`users_${name}`);'],
    ['sql() with string concatenation', "export const q = sql('users' + name);"],
  ])(
    'rejects %s',
    async (_, code) => {
      const messages = await sqlMessages(header + code);
      expect(messages).toHaveLength(1);
      expect(messages[0]).toMatch(/tagged-template parameters/);
    },
    30_000,
  );

  it('accepts tagged-template parameters', async () => {
    const code = 'export const q = sql`select * from users where name = ${name}`;';
    expect(await sqlMessages(header + code)).toEqual([]);
  }, 30_000);

  it('leaves tests and tooling alone (they apply migrations with unsafe())', async () => {
    const code = 'export const q = sql.unsafe("select 1");';
    expect(await sqlMessages(header + code, 'tests/support/example.ts')).toEqual([]);
  }, 30_000);
});
