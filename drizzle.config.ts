import { existsSync } from 'node:fs';
import { defineConfig } from 'drizzle-kit';
import { envVariables } from './src/config/env.js';
import { APP_SCHEMA } from './src/database/app-schema.js';

// drizzle-kit runs outside Nest, so it reads `.env` itself and validates it
// with the application's schema: `db:migrate` and `db:push` target the
// database the service would.
if (existsSync('.env')) process.loadEnvFile('.env');
const { DATABASE_URL } = envVariables
  .pick({ DATABASE_URL: true })
  .parse(process.env);

/** Tables are `*.table.ts` files under `src/`, every one in the `app` schema. */
export default defineConfig({
  dialect: 'postgresql',
  schema: ['./src/database/app-schema.ts', './src/**/*.table.ts'],
  out: './drizzle',
  schemaFilter: [APP_SCHEMA],
  dbCredentials: { url: DATABASE_URL },
  verbose: true,
});
