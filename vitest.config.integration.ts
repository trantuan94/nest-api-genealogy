import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { defineConfig } from 'vitest/config';

/**
 * Specs against a real PostgreSQL (`*.integration.spec.ts`). The database is
 * `DATABASE_URL`, from the environment or `.env.test.local` (gitignored): a
 * database of its own, since the specs create and drop what they use. One file
 * at a time: they share it.
 */
const ENV_FILE = '.env.test.local';
const fileEnv = existsSync(ENV_FILE)
  ? parseEnv(readFileSync(ENV_FILE, 'utf8'))
  : {};

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['src/**/*.integration.spec.ts', 'test/**/*.integration.spec.ts'],
    // The environment wins over the file, as everywhere else.
    env: {
      // A signing key for the specs alone, unless one is given.
      JWT_SECRET: 'integration-only-secret-of-at-least-32-bytes',
      // And for the unsubscribe links of giỗ reminders.
      REMINDERS_SECRET: 'integration-only-reminders-secret-32-bytes',
      MAIL_FROM: 'Gia phả <giapha@example.com>',
      PUBLIC_URL: 'https://giapha.example',
      ...fileEnv,
      ...definedOnly(process.env),
    },
    fileParallelism: false,
  },
});

function definedOnly(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
}
