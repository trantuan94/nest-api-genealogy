import { existsSync } from 'node:fs';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { envSchema } from './config/env.js';
import { poolConfigFor } from './database/pool-config.js';

/**
 * Applies the committed migrations (`drizzle/`): the production release step,
 * `npm run db:migrate:prod`, run once before the new version starts. It needs
 * no drizzle-kit (a devDependency), only `drizzle-orm` and the `drizzle/`
 * folder shipped next to `dist/`. In development, `npm run db:migrate` does
 * the same through drizzle-kit.
 */
const MIGRATIONS_FOLDER = './drizzle';

if (existsSync('.env')) process.loadEnvFile('.env');
const env = envSchema.parse(process.env);
const db = drizzle({ connection: poolConfigFor(env) });
try {
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  console.log(`Migrations from ${MIGRATIONS_FOLDER} are applied.`);
} finally {
  await db.$client.end();
}
