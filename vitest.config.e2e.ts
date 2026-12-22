import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    env: {
      // AppModule validates DATABASE_URL and REDIS_URL at import. The pool connects on the
      // first query, so a route that touches no table needs no database.
      DATABASE_URL:
        process.env.DATABASE_URL ?? 'postgres://e2e@127.0.0.1:1/unused',
      // Likewise: the Redis client connects on its first command.
      REDIS_URL: process.env.REDIS_URL ?? 'redis://127.0.0.1:1',
      JWT_SECRET:
        process.env.JWT_SECRET ?? 'e2e-only-secret-of-at-least-32-bytes!!',
    },
  },
});
