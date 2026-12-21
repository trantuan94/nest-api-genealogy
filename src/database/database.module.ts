import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DrizzleModule } from '@nestjs/drizzle';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Env } from '../config/env.js';
import { poolConfigFor } from './pool-config.js';

/**
 * The service's one PostgreSQL database, through `@nestjs/drizzle`: inject it
 * with `@InjectDrizzle() db: Database` (`./database.ts`) in any provider, or
 * extend `BasePgRepository`.
 *
 * The pg pool connects lazily, on the first query, so building the module
 * graph opens nothing and a database that is down fails readiness
 * (`/health/readiness`), not the boot. `@nestjs/drizzle` ends the pool on
 * `app.close()` and, with `enableShutdownHooks()` in `main.ts`, on SIGTERM.
 *
 * Migrations are NOT run here: with several instances starting at once each
 * would try. They are a release step (`npm run db:migrate:prod`).
 */
@Module({
  imports: [
    DrizzleModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        drizzle,
        connection: poolConfigFor({
          DATABASE_URL: config.get('DATABASE_URL', { infer: true }),
          DB_POOL_MAX: config.get('DB_POOL_MAX', { infer: true }),
          DB_STATEMENT_TIMEOUT_MS: config.get('DB_STATEMENT_TIMEOUT_MS', {
            infer: true,
          }),
        }),
      }),
    }),
  ],
})
export class DatabaseModule {}
