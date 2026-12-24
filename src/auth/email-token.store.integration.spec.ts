import type { AuthenticationStorage } from '@nestjs/authentication';
import { authenticationStoreContract } from '@nestjs/authentication/testing';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Database } from '../database/database.js';
import { DrizzleEmailTokenStore } from './email-token.store.js';

/** `DrizzleEmailTokenStore` against `@nestjs/authentication`'s own contract suite. */
describe('DrizzleEmailTokenStore (integration)', () => {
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
      await db.execute(sql`truncate app.email_tokens`);
      return { emailTokens: new DrizzleEmailTokenStore(db, storage) };
    },
    { contracts: ['emailTokens'], concurrent: true },
  );

  it('runs the contract cases', () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  for (const c of cases) it(c.name, () => c.run());
});
