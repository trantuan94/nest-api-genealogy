import type { INestApplication } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createClient } from '@redis/client';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import type { Database } from '../src/database/database.js';
import { setupSecurity } from '../src/security/security.js';
import { STRICT_PER_IP } from '../src/throttling/throttles.js';
import { signUnsubscribeToken } from '../src/reminders/unsubscribe-token.js';

interface Account {
  id: string;
  auth: Record<string, string>;
}

/**
 * Giỗ reminders on a real PostgreSQL: an account's own setting, and the
 * one-click link in a reminder mail that turns it off without signing in.
 */
describe('Giỗ reminders (integration)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let tokens: TokenService;
  let member: Account;

  beforeAll(async () => {
    const migrator = drizzle({ connection: process.env.DATABASE_URL! });
    try {
      await migrate(migrator, { migrationsFolder: './drizzle' });
    } finally {
      await migrator.$client.end();
    }
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .compile();
    app = moduleRef.createNestApplication();
    setupSecurity(app, { NODE_ENV: 'test', CORS_ORIGINS: undefined });
    await app.init();
    db = app.get<Database>(getDrizzleToken());
    tokens = app.get(TokenService);
  });

  beforeEach(async () => {
    await db.execute(
      sql`truncate app.reminder_deliveries, app.users, app.refresh_tokens cascade`,
    );
    const redis = await createClient({ url: process.env.REDIS_URL }).connect();
    try {
      const keys = await redis.keys(
        `${process.env.CACHE_NAMESPACE}:throttle:*`,
      );
      if (keys.length > 0) await redis.del(keys);
    } finally {
      redis.destroy();
    }
    member = await account();
  });

  afterAll(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());

  const account = async (): Promise<Account> => {
    const { rows } = await db.execute<{ id: string }>(
      sql`insert into app.users (email, password_hash, display_name, role, status)
          values (${`member-${crypto.randomUUID()}@example.com`}, 'x', 'member', 'member', 'active')
          returning id`,
    );
    const id = rows[0]!.id;
    const { accessToken } = await tokens.issue(id, { method: 'password' });
    return { id, auth: { Authorization: `Bearer ${accessToken}` } };
  };

  const enabled = async (id: string): Promise<boolean> => {
    const { rows } = await db.execute<{ reminders_enabled: boolean }>(
      sql`select reminders_enabled from app.users where id = ${id}`,
    );
    return rows[0]!.reminders_enabled;
  };

  const tokenFor = (id: string) =>
    signUnsubscribeToken(process.env.REMINDERS_SECRET!, id);

  describe('/me/reminders', () => {
    it('is off until the account turns it on', async () => {
      await http()
        .get('/me/reminders')
        .set(member.auth)
        .expect(200, { enabled: false });

      await http()
        .put('/me/reminders')
        .set(member.auth)
        .send({ enabled: true })
        .expect(200, { enabled: true });

      await http()
        .get('/me/reminders')
        .set(member.auth)
        .expect(200, { enabled: true });
      expect(await enabled(member.id)).toBe(true);
    });

    it('turns it off again', async () => {
      await db.execute(
        sql`update app.users set reminders_enabled = true where id = ${member.id}`,
      );
      await http()
        .put('/me/reminders')
        .set(member.auth)
        .send({ enabled: false })
        .expect(200, { enabled: false });
      expect(await enabled(member.id)).toBe(false);
    });

    it('changes only the caller’s own setting', async () => {
      const other = await account();
      await http()
        .put('/me/reminders')
        .set(member.auth)
        .send({ enabled: true })
        .expect(200);
      expect(await enabled(other.id)).toBe(false);
    });

    it('refuses a body that is not { enabled: boolean }', async () => {
      await http()
        .put('/me/reminders')
        .set(member.auth)
        .send({ enabled: 'yes' })
        .expect(400);
      await http()
        .put('/me/reminders')
        .set(member.auth)
        .send({ enabled: true, extra: 1 })
        .expect(400);
    });

    it('needs a signed-in account', async () => {
      await http().get('/me/reminders').expect(401);
      await http().put('/me/reminders').send({ enabled: true }).expect(401);
    });
  });

  describe('/reminders/unsubscribe', () => {
    beforeEach(async () => {
      await db.execute(
        sql`update app.users set reminders_enabled = true where id = ${member.id}`,
      );
    });

    it('asks to confirm on GET, and changes nothing', async () => {
      const response = await http()
        .get('/reminders/unsubscribe')
        .query({ token: tokenFor(member.id) })
        .expect(200)
        .expect('Content-Type', /text\/html/)
        .expect('Cache-Control', 'no-store');
      expect(response.text).toContain('<form method="post"');
      expect(await enabled(member.id)).toBe(true);
    });

    it('turns reminders off on POST, without signing in', async () => {
      const response = await http()
        .post('/reminders/unsubscribe')
        .query({ token: tokenFor(member.id) })
        .expect(200)
        .expect('Content-Type', /text\/html/);
      expect(response.text).toContain('Đã tắt nhắc giỗ');
      expect(await enabled(member.id)).toBe(false);
    });

    it('accepts the one-click POST a mail client sends', async () => {
      await http()
        .post('/reminders/unsubscribe')
        .query({ token: tokenFor(member.id) })
        .type('form')
        .send('List-Unsubscribe=One-Click')
        .expect(200);
      expect(await enabled(member.id)).toBe(false);
    });

    it('refuses a tampered or foreign token, and changes nothing', async () => {
      const other = await account();
      const [, signature] = tokenFor(member.id).split('.');
      for (const token of [
        `${other.id}.${signature}`,
        signUnsubscribeToken(
          'another-secret-of-at-least-32-bytes!!',
          member.id,
        ),
        'not-a-token',
      ]) {
        const response = await http()
          .post('/reminders/unsubscribe')
          .query({ token })
          .expect(400);
        expect(response.text).toContain('Liên kết không hợp lệ');
      }
      await http()
        .get('/reminders/unsubscribe')
        .query({ token: 'not-a-token' })
        .expect(400);
      expect(await enabled(member.id)).toBe(true);
    });

    it('answers a missing, repeated or overlong token with the page too', async () => {
      for (const query of [
        {},
        { token: '' },
        { token: ['a', 'b'] },
        { token: 'x'.repeat(500) },
      ]) {
        for (const response of [
          await http().get('/reminders/unsubscribe').query(query).expect(400),
          await http().post('/reminders/unsubscribe').query(query).expect(400),
        ]) {
          expect(response.text).toContain('Liên kết không hợp lệ');
        }
      }
      expect(await enabled(member.id)).toBe(true);
    });

    it('lets the form post its real Origin, which the CSRF check accepts', async () => {
      const query = { token: tokenFor(member.id) };
      // Under helmet's `no-referrer` a browser would post `Origin: null`.
      await http()
        .get('/reminders/unsubscribe')
        .query(query)
        .expect('Referrer-Policy', 'same-origin');
      await http()
        .post('/reminders/unsubscribe')
        .query(query)
        .set({ Host: 'giapha.example', Origin: 'http://giapha.example' })
        .expect(200);
      expect(await enabled(member.id)).toBe(false);
    });

    it('serves more recipients behind one address than a sign-in route would', async () => {
      const token = tokenFor(member.id);
      for (let i = 0; i <= STRICT_PER_IP; i++) {
        await http()
          .post('/reminders/unsubscribe')
          .query({ token })
          .expect(200);
      }
    });
  });
});
