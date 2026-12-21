import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { APP_SCHEMA } from '../src/database/app-schema.js';
import type { Database } from '../src/database/database.js';

/**
 * The application against a real PostgreSQL (`DATABASE_URL`, see
 * `vitest.config.integration.ts`): the committed migrations apply, the
 * injected database answers, readiness says so, and closing the application
 * ends the pool.
 */
describe('Database (integration)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const db = drizzle({ connection: process.env.DATABASE_URL! });
    try {
      await migrate(db, { migrationsFolder: './drizzle' });
    } finally {
      await db.$client.end();
    }

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('applies the committed migrations, creating the app schema', async () => {
    const db = app.get<Database>(getDrizzleToken());
    const { rows } = await db.execute<{ present: boolean }>(
      sql`select exists (select 1 from pg_namespace where nspname = ${APP_SCHEMA}) as present`,
    );
    expect(rows[0]?.present).toBe(true);
  });

  it('is ready once the database and Redis answer', async () => {
    await request(app.getHttpServer())
      .get('/health/readiness')
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          status: 'ok',
          info: { database: { status: 'up' }, redis: { status: 'up' } },
        });
      });
  });

  it('ends the pool when the application closes', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const other = moduleRef.createNestApplication();
    await other.init();
    const db = other.get<Database>(getDrizzleToken());
    await db.execute(sql`select 1`);

    await other.close();

    expect(db.$client.ended).toBe(true);
  });
});
