import type { AuthenticationStorage } from '@nestjs/authentication';
import { authenticationStoreContract } from '@nestjs/authentication/testing';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Database } from '../database/database.js';
import { DrizzleRefreshTokenStore } from './refresh-token.store.js';

/**
 * `DrizzleRefreshTokenStore` against `@nestjs/authentication`'s own contract
 * suite, on a real PostgreSQL and a pooled connection, so its concurrency
 * cases really race (one spend of a token, never two).
 */
describe('DrizzleRefreshTokenStore (integration)', () => {
  const db = drizzle({
    connection: { connectionString: process.env.DATABASE_URL!, max: 8 },
  }) as unknown as Database;
  const storage = {
    registerSource: () => undefined,
  } as unknown as AuthenticationStorage;

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: './drizzle' });
  });

  afterAll(async () => {
    await db.$client.end();
  });

  const cases = authenticationStoreContract(
    async () => {
      await db.execute(sql`truncate app.refresh_tokens`);
      return { refreshTokens: new DrizzleRefreshTokenStore(db, storage) };
    },
    { contracts: ['refreshTokens'], concurrent: true },
  );

  it('runs the contract cases', () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  for (const c of cases) it(c.name, () => c.run());
});
