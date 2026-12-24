import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';
import { createClient } from '@redis/client';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import type { Database } from '../src/database/database.js';
import { UsersService } from '../src/users/users.service.js';

/**
 * Sign-up, sign-in, refresh and the role checks, through the real routes,
 * guards and policies, on a real PostgreSQL (`vitest.config.integration.ts`).
 */
describe('Authentication and roles (integration)', () => {
  let app: INestApplication<App>;
  let db: Database;
  const PASSWORD = 'correct horse battery';

  beforeAll(async () => {
    const migrator = drizzle({ connection: process.env.DATABASE_URL! });
    try {
      await migrate(migrator, { migrationsFolder: './drizzle' });
    } finally {
      await migrator.$client.end();
    }
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      // The default cost is ~0.3 s a hash.
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Database>(getDrizzleToken());
  });

  /** The rate limits' counts outlive a test, in Redis: each starts with none. */
  const clearRateLimits = async () => {
    const redis = await createClient({ url: process.env.REDIS_URL }).connect();
    try {
      const keys = await redis.keys(
        `${process.env.CACHE_NAMESPACE}:throttle:*`,
      );
      if (keys.length > 0) await redis.del(keys);
    } finally {
      redis.destroy();
    }
  };

  beforeEach(async () => {
    await db.execute(sql`truncate app.users, app.refresh_tokens cascade`);
    await clearRateLimits();
  });

  afterAll(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());

  const signUp = (email: string) =>
    http()
      .post('/auth/sign-up')
      .send({ email, password: PASSWORD, displayName: email.split('@')[0] });

  const signIn = async (email: string, password = PASSWORD) => {
    const response = await http()
      .post('/auth/sign-in')
      .send({ email, password })
      .expect(200);
    return response.body as { accessToken: string; refreshToken: string };
  };

  /**
   * Signed up, approved and signed in: the first one is the admin. Approved
   * in SQL, so a test of something else needs no reviewer; the approval
   * routes have tests of their own.
   */
  const account = async (email: string) => {
    const { body } = await signUp(email).expect(201);
    await db.execute(
      sql`update app.users set status = 'active' where id = ${body.id}`,
    );
    return { id: body.id as string, ...(await signIn(email)) };
  };

  /** Signed up and in, awaiting approval. */
  const pending = async (email: string) => {
    const { body } = await signUp(email).expect(201);
    expect(body.status).toBe('pending');
    return { id: body.id as string, ...(await signIn(email)) };
  };

  const waitUntil = async (done: () => Promise<boolean>) => {
    for (const deadline = Date.now() + 5_000; Date.now() < deadline;) {
      if (await done()) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('timed out waiting for the requests to block');
  };

  /** Resolves once `count` backends wait on a lock. */
  const blocked = (count: number) =>
    waitUntil(async () => {
      // Asked outside the gate's transaction, which would see one snapshot.
      const { rows } = await db.execute<{ waiting: number }>(
        sql`select count(*)::int as waiting from pg_stat_activity
             where datname = current_database() and wait_event_type = 'Lock'`,
      );
      return rows[0]!.waiting >= count;
    });

  /**
   * Holds the advisory lock `key` on a connection of its own while `run`
   * starts requests and acts; commits, so they go on, before `run` awaits
   * them. `run` gets the open connection and a `release` to call.
   */
  const withGate = async (
    key: string,
    run: (gate: Client, release: () => Promise<void>) => Promise<void>,
  ) => {
    const gate = new Client({ connectionString: process.env.DATABASE_URL });
    await gate.connect();
    try {
      await gate.query('begin');
      await gate.query('select pg_advisory_xact_lock(hashtext($1))', [key]);
      await run(gate, async () => {
        await gate.query('commit');
      });
    } finally {
      await gate.end();
    }
  };

  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  const setRole = (admin: string, id: string, role: string) =>
    http().patch(`/users/${id}/role`).set(bearer(admin)).send({ role });

  it('makes the first account an active admin and every later one a pending member', async () => {
    const first = await account('first@example.com');
    const second = await pending('second@example.com');

    await http()
      .get('/auth/me')
      .set(bearer(first.accessToken))
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          email: 'first@example.com',
          role: 'admin',
        }),
      );
    await http()
      .get('/auth/me')
      .set(bearer(second.accessToken))
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({ role: 'member', status: 'pending' }),
      );
  });

  it('makes exactly one admin of first sign-ups that all count before any inserts', async () => {
    // EXCLUSIVE blocks INSERT but not SELECT: every sign-up counts zero users,
    // then waits to insert. Only the advisory lock makes them count in turn.
    const gate = new Client({ connectionString: process.env.DATABASE_URL });
    await gate.connect();
    try {
      await gate.query('begin');
      await gate.query('lock table app.users in exclusive mode');
      const racers = Array.from({ length: 4 }, (_, i) =>
        signUp(`racer${i}@example.com`).then((r) => r.status),
      );
      // Asked outside the gate's transaction, which would see one snapshot.
      await waitUntil(async () => {
        const { rows } = await db.execute<{ waiting: number }>(
          sql`select count(*)::int as waiting from pg_stat_activity
               where datname = current_database() and wait_event_type = 'Lock'`,
        );
        return rows[0]!.waiting >= racers.length;
      });
      await gate.query('commit');
      expect(await Promise.all(racers)).toEqual([201, 201, 201, 201]);
    } finally {
      await gate.end();
    }

    const { rows } = await db.execute<{ admins: number }>(
      sql`select count(*)::int as admins from app.users where role = 'admin'`,
    );
    expect(rows[0]?.admins).toBe(1);
  });

  it('refuses a taken email whatever its case, and a role chosen at sign-up', async () => {
    await signUp('an@example.com').expect(201);
    await signUp('  AN@Example.com ').expect(409);
    await http()
      .post('/auth/sign-up')
      .send({
        email: 'b@example.com',
        password: PASSWORD,
        displayName: 'B',
        role: 'admin',
      })
      .expect(400);
  });

  it('answers a wrong password and an unknown email alike', async () => {
    await signUp('an@example.com').expect(201);

    const wrong = await http()
      .post('/auth/sign-in')
      .send({ email: 'an@example.com', password: 'not it' })
      .expect(401);
    const unknown = await http()
      .post('/auth/sign-in')
      .send({ email: 'nobody@example.com', password: 'not it' })
      .expect(401);

    expect(unknown.body).toEqual(wrong.body);
  });

  it('never answers a password hash', async () => {
    const admin = await account('admin@example.com');
    const responses = await Promise.all([
      http().get('/auth/me').set(bearer(admin.accessToken)),
      http().get('/users').set(bearer(admin.accessToken)),
      http().get(`/users/${admin.id}`).set(bearer(admin.accessToken)),
    ]);
    for (const response of responses) {
      expect(JSON.stringify(response.body)).not.toMatch(/password|scrypt/i);
    }
  });

  it('rotates refresh tokens, and ends the sign-in when a spent one comes back', async () => {
    const { refreshToken } = await account('an@example.com');

    const rotated = await http()
      .post('/auth/refresh')
      .send({ refreshToken })
      .expect(200);
    const successor = rotated.body.refreshToken as string;
    expect(successor).not.toBe(refreshToken);

    await http().post('/auth/refresh').send({ refreshToken }).expect(401);
    // Two parties held it: the successor is revoked too.
    await http()
      .post('/auth/refresh')
      .send({ refreshToken: successor })
      .expect(401);
  });

  it('signs out by revoking the refresh token, answering an unknown one alike', async () => {
    const { refreshToken } = await account('an@example.com');

    await http().post('/auth/sign-out').send({ refreshToken }).expect(204);
    await http().post('/auth/refresh').send({ refreshToken }).expect(401);
    await http()
      .post('/auth/sign-out')
      .send({ refreshToken: 'unknown' })
      .expect(204);
  });

  it('lets only an admin administer accounts', async () => {
    const admin = await account('admin@example.com');
    const editor = await account('editor@example.com');
    const member = await account('member@example.com');
    await setRole(admin.accessToken, editor.id, 'editor').expect(200);

    await http().get('/users').expect(401);
    await http().get('/users').set(bearer(member.accessToken)).expect(403);
    await http().get('/users').set(bearer(editor.accessToken)).expect(403);
    await setRole(editor.accessToken, member.id, 'admin').expect(403);
    await http()
      .get('/users?role=editor')
      .set(bearer(admin.accessToken))
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({ total: 1, page: 1 });
        expect(body.data[0].email).toBe('editor@example.com');
      });
  });

  it('applies a role change to tokens already issued', async () => {
    const admin = await account('admin@example.com');
    const other = await account('other@example.com');
    await http().get('/users').set(bearer(other.accessToken)).expect(403);

    await setRole(admin.accessToken, other.id, 'admin').expect(200);

    await http().get('/users').set(bearer(other.accessToken)).expect(200);
  });

  it('shuts a disabled account out at once: its tokens and its password', async () => {
    const admin = await account('admin@example.com');
    const other = await account('other@example.com');

    await http()
      .patch(`/users/${other.id}/status`)
      .set(bearer(admin.accessToken))
      .send({ status: 'disabled' })
      .expect(200);

    await http().get('/auth/me').set(bearer(other.accessToken)).expect(401);
    await http()
      .post('/auth/refresh')
      .send({ refreshToken: other.refreshToken })
      .expect(401);
    await http()
      .post('/auth/sign-in')
      .send({ email: 'other@example.com', password: PASSWORD })
      .expect(401);
  });

  it('never leaves the system without an active admin', async () => {
    const admin = await account('admin@example.com');

    await setRole(admin.accessToken, admin.id, 'editor').expect(409);
    await http()
      .patch(`/users/${admin.id}/status`)
      .set(bearer(admin.accessToken))
      .send({ status: 'disabled' })
      .expect(409);
  });

  it('keeps an admin when two admins demote each other at once', async () => {
    const a = await account('a@example.com');
    const b = await account('b@example.com');
    await setRole(a.accessToken, b.id, 'admin').expect(200);

    const users = app.get(UsersService);
    const results = await Promise.allSettled([
      users.changeRole(a.id, 'member'),
      users.changeRole(b.id, 'member'),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const { rows } = await db.execute<{ admins: number }>(
      sql`select count(*)::int as admins from app.users where role = 'admin' and status = 'active'`,
    );
    expect(rows[0]?.admins).toBe(1);
  });

  it('changes a password only against the current one, ending other sign-ins', async () => {
    const me = await account('an@example.com');
    const change = (currentPassword: string) =>
      http()
        .patch('/auth/me/password')
        .set(bearer(me.accessToken))
        .send({ currentPassword, newPassword: 'a brand new secret' });

    await change('not it').expect(401);
    await change(PASSWORD).expect(204);

    await http()
      .post('/auth/refresh')
      .send({ refreshToken: me.refreshToken })
      .expect(401);
    await http()
      .post('/auth/sign-in')
      .send({ email: 'an@example.com', password: PASSWORD })
      .expect(401);
    await signIn('an@example.com', 'a brand new secret');
  });

  it.each([
    ['its password was changed', "password_hash = 'replaced'"],
    ['it was disabled', "status = 'disabled'"],
  ])(
    'issues no tokens to a sign-in proven just before %s',
    async (_, change) => {
      const me = await account('an@example.com');
      await withGate(`session:${me.id}`, async (gate, release) => {
        const signingIn = http()
          .post('/auth/sign-in')
          .send({ email: 'an@example.com', password: PASSWORD })
          .then((r) => r.status);
        // Its password is checked; it waits to issue.
        await blocked(1);
        // What a change does under that lock: write, then revoke.
        await gate.query(`update app.users set ${change} where id = $1`, [
          me.id,
        ]);
        await gate.query(
          'update app.refresh_tokens set revoked = true where user_id = $1',
          [me.id],
        );
        await release();
        expect(await signingIn).toBe(401);
      });
    },
  );

  it('leaves no live refresh token when a disable meets a sign-in', async () => {
    const admin = await account('admin@example.com');
    const member = await account('member@example.com');
    await withGate(`session:${member.id}`, async (_, release) => {
      const signingIn = http()
        .post('/auth/sign-in')
        .send({ email: 'member@example.com', password: PASSWORD })
        .then((r) => r.status);
      await blocked(1);
      const disabling = http()
        .patch(`/users/${member.id}/status`)
        .set(bearer(admin.accessToken))
        .send({ status: 'disabled' })
        .then((r) => r.status);
      // The disable waits for the session too.
      await blocked(2);
      await release();
      expect(await disabling).toBe(200);
      await signingIn;
    });
    const { rows } = await db.execute<{ live: number }>(
      sql`select count(*)::int as live from app.refresh_tokens
           where user_id = ${member.id} and not revoked`,
    );
    expect(rows[0]?.live).toBe(0);
  });

  it('answers 409 to the second of two password changes proven at once', async () => {
    const me = await account('an@example.com');
    await withGate(`session:${me.id}`, async (_, release) => {
      const changes = ['first new secret', 'second new secret'].map(
        (newPassword) =>
          http()
            .patch('/auth/me/password')
            .set(bearer(me.accessToken))
            .send({ currentPassword: PASSWORD, newPassword })
            .then((r) => r.status),
      );
      await blocked(2);
      await release();
      expect((await Promise.all(changes)).sort((a, b) => a - b)).toEqual([
        204, 409,
      ]);
    });
  });

  it('saves no live token for a refresh in flight while the account is revoked', async () => {
    const me = await account('an@example.com');
    await withGate(`refresh-tokens:user:${me.id}`, async (gate, release) => {
      const refreshing = http()
        .post('/auth/refresh')
        .send({ refreshToken: me.refreshToken })
        .then((r) => r);
      // The old token is spent; saving the new one waits.
      await blocked(1);
      await gate.query(
        'update app.refresh_tokens set revoked = true where user_id = $1',
        [me.id],
      );
      await release();
      const { status, body } = await refreshing;
      expect(status).toBe(200);
      await http()
        .post('/auth/refresh')
        .send({ refreshToken: (body as { refreshToken: string }).refreshToken })
        .expect(401);
    });
  });

  it('signs in, changes a password and disables an account on a one-connection pool', async () => {
    // Anything that takes a second pooled connection while it holds a
    // transaction waits for itself, until the pool's checkout timeout (5s).
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .overrideProvider(getDrizzleToken())
      .useValue(
        drizzle({
          connection: { connectionString: process.env.DATABASE_URL, max: 1 },
        }),
      )
      .compile();
    const narrow = moduleRef.createNestApplication();
    await narrow.init();
    try {
      const at = () => request(narrow.getHttpServer());
      const signUpAt = (email: string) =>
        at()
          .post('/auth/sign-up')
          .send({ email, password: PASSWORD, displayName: 'x' })
          .expect(201);
      const signInAt = async (email: string, password = PASSWORD) =>
        (await at().post('/auth/sign-in').send({ email, password }).expect(200))
          .body as { accessToken: string };

      await signUpAt('admin@example.com');
      const { body: member } = await signUpAt('member@example.com');
      const admin = await signInAt('admin@example.com');
      const own = await signInAt('member@example.com');
      await at()
        .patch('/auth/me/password')
        .set(bearer(own.accessToken))
        .send({ currentPassword: PASSWORD, newPassword: 'a brand new secret' })
        .expect(204);
      await at()
        .patch(`/users/${(member as { id: string }).id}/status`)
        .set(bearer(admin.accessToken))
        .send({ status: 'disabled' })
        .expect(200);
    } finally {
      await narrow.close();
    }
  }, 30_000);

  describe('pending accounts', () => {
    const PENDING = { errorCode: 'ACCOUNT_PENDING', statusCode: 403 };

    const approve = (token: string, id: string, body: object = {}) =>
      http()
        .post(`/pending-accounts/${id}/approve`)
        .set(bearer(token))
        .send(body);
    const reject = (token: string, id: string) =>
      http().post(`/pending-accounts/${id}/reject`).set(bearer(token));

    it('lets a pending account read itself, change its password and sign out, and nothing else', async () => {
      await account('admin@example.com');
      const waiting = await pending('waiting@example.com');

      await http().get('/auth/me').set(bearer(waiting.accessToken)).expect(200);
      for (const path of [
        '/users',
        '/pending-accounts',
        `/users/${waiting.id}`,
      ]) {
        await http()
          .get(path)
          .set(bearer(waiting.accessToken))
          .expect(403)
          .expect(({ body }) => expect(body).toMatchObject(PENDING));
      }
      const rotated = await http()
        .post('/auth/refresh')
        .send({ refreshToken: waiting.refreshToken })
        .expect(200);
      await http()
        .patch('/auth/me/password')
        .set(bearer(waiting.accessToken))
        .send({
          currentPassword: PASSWORD,
          newPassword: 'another horse battery',
        })
        .expect(204);
      await http()
        .post('/auth/sign-out')
        .send({ refreshToken: rotated.body.refreshToken })
        .expect(204);
    });

    it('lists the pending accounts, oldest first, to an editor and an admin only', async () => {
      const admin = await account('admin@example.com');
      const editor = await account('editor@example.com');
      const member = await account('member@example.com');
      await setRole(admin.accessToken, editor.id, 'editor').expect(200);
      await pending('first@example.com');
      await pending('second@example.com');

      for (const token of [admin.accessToken, editor.accessToken]) {
        await http()
          .get('/pending-accounts')
          .set(bearer(token))
          .expect(200)
          .expect(({ body }) => {
            expect(body.total).toBe(2);
            expect(body.data.map((u: { email: string }) => u.email)).toEqual([
              'first@example.com',
              'second@example.com',
            ]);
          });
      }
      await http()
        .get('/pending-accounts')
        .set(bearer(member.accessToken))
        .expect(403)
        .expect(({ body }) => expect(body.errorCode).toBeUndefined());
      await http().get('/pending-accounts').expect(401);
    });

    it('lets an approved account in at once, with the role it was given', async () => {
      const admin = await account('admin@example.com');
      const waiting = await pending('waiting@example.com');

      await approve(admin.accessToken, waiting.id, { role: 'editor' })
        .expect(200)
        .expect(({ body }) =>
          expect(body).toMatchObject({ status: 'active', role: 'editor' }),
        );
      // The token issued while pending: the account is loaded per request.
      await http()
        .get('/pending-accounts')
        .set(bearer(waiting.accessToken))
        .expect(200);
    });

    it('lets an editor approve members only, and an admin grant any role', async () => {
      const admin = await account('admin@example.com');
      const editor = await account('editor@example.com');
      await setRole(admin.accessToken, editor.id, 'editor').expect(200);
      const a = await pending('a@example.com');
      const b = await pending('b@example.com');

      for (const role of ['editor', 'admin']) {
        await approve(editor.accessToken, a.id, { role }).expect(403);
      }
      await approve(editor.accessToken, a.id)
        .expect(200)
        .expect(({ body }) => expect(body.role).toBe('member'));
      await approve(admin.accessToken, b.id, { role: 'admin' })
        .expect(200)
        .expect(({ body }) => expect(body.role).toBe('admin'));
    });

    it('shuts a rejected account out: its tokens and its password', async () => {
      const admin = await account('admin@example.com');
      const waiting = await pending('waiting@example.com');

      await reject(admin.accessToken, waiting.id)
        .expect(200)
        .expect(({ body }) => expect(body.status).toBe('disabled'));

      await http().get('/auth/me').set(bearer(waiting.accessToken)).expect(401);
      await http()
        .post('/auth/refresh')
        .send({ refreshToken: waiting.refreshToken })
        .expect(401);
      await http()
        .post('/auth/sign-in')
        .send({ email: 'waiting@example.com', password: PASSWORD })
        .expect(401);
    });

    it('answers 409 for an account not awaiting approval, 404 for none', async () => {
      const admin = await account('admin@example.com');
      const active = await account('active@example.com');

      await approve(admin.accessToken, active.id).expect(409);
      await reject(admin.accessToken, active.id).expect(409);
      await approve(admin.accessToken, crypto.randomUUID()).expect(404);
      await reject(admin.accessToken, crypto.randomUUID()).expect(404);
      await approve(admin.accessToken, 'not-a-uuid').expect(400);
    });

    it('lets one of two reviewers deciding at once win, the other hearing 409', async () => {
      const admin = await account('admin@example.com');
      const waiting = await pending('waiting@example.com');

      const answers = await Promise.all([
        approve(admin.accessToken, waiting.id),
        reject(admin.accessToken, waiting.id),
      ]);

      expect(answers.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        200, 409,
      ]);
    });

    it('leaves no live refresh token when a rejection meets a sign-in', async () => {
      const admin = await account('admin@example.com');
      const { body } = await signUp('waiting@example.com').expect(201);

      await withGate(`session:${body.id}`, async (_gate, release) => {
        const signingIn = http()
          .post('/auth/sign-in')
          .send({ email: 'waiting@example.com', password: PASSWORD })
          .then((r) => r);
        const rejecting = reject(admin.accessToken, body.id).then((r) => r);
        await blocked(2);
        await release();
        await Promise.all([signingIn, rejecting]);
      });

      const { rows } = await db.execute<{ live: number }>(
        sql`select count(*)::int as live from app.refresh_tokens
             where user_id = ${body.id} and not revoked and used_at is null`,
      );
      expect(rows[0]!.live).toBe(0);
    });

    it('never lets an administrator set an account back to pending', async () => {
      const admin = await account('admin@example.com');
      const other = await account('other@example.com');

      await http()
        .patch(`/users/${other.id}/status`)
        .set(bearer(admin.accessToken))
        .send({ status: 'pending' })
        .expect(400);
    });
  });

  describe('rate limits', () => {
    const attempt = (email: string, password = 'wrong password') =>
      http().post('/auth/sign-in').send({ email, password });

    it('limits sign-in attempts per email and IP, saying when to retry', async () => {
      for (let i = 0; i < 10; i += 1)
        await attempt('an@example.com').expect(401);
      const refused = await attempt('an@example.com').expect(429);
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
      // The right password too, while the block lasts.
      await attempt('an@example.com', PASSWORD).expect(429);
      // Another email from the same address is still answered.
      await attempt('other@example.com').expect(401);
    });

    it('limits sign-in attempts per IP across emails', async () => {
      for (let i = 0; i < 30; i += 1) {
        await attempt(`spray${i}@example.com`).expect(401);
      }
      await attempt('fresh@example.com').expect(429);
    });

    it('limits sign-ups per IP', async () => {
      for (let i = 0; i < 20; i += 1)
        await signUp(`new${i}@example.com`).expect(201);
      await signUp('one-more@example.com').expect(429);
    });

    it('limits password guesses per signed-in account, not across accounts', async () => {
      const first = await account('first@example.com');
      const second = await account('second@example.com');
      const guess = (token: string) =>
        http().patch('/auth/me/password').set(bearer(token)).send({
          currentPassword: 'a guess',
          newPassword: 'a brand new secret',
        });
      for (let i = 0; i < 10; i += 1)
        await guess(first.accessToken).expect(401);
      await guess(first.accessToken).expect(429);
      await guess(second.accessToken).expect(401);
    });

    it('never limits the probes', async () => {
      for (let i = 0; i < 105; i += 1) {
        await http().get('/health/liveness').expect(200);
      }
    });
  });

  it('keeps the probes and the root open', async () => {
    await http().get('/health/liveness').expect(200);
    await http().get('/health/readiness').expect(200);
    await http().get('/').expect(200);
  });

  it('refuses a malformed account id with 400, an unknown one with 404', async () => {
    const admin = await account('admin@example.com');
    await http()
      .get('/users/not-a-uuid')
      .set(bearer(admin.accessToken))
      .expect(400);
    await http()
      .get('/users/0193f2a0-0000-7000-8000-000000000000')
      .set(bearer(admin.accessToken))
      .expect(404);
  });

  it('answers 503 for every address when resetting by email is not configured', async () => {
    await signUp('an@example.com').expect(201);
    for (const email of ['an@example.com', 'nobody@example.com']) {
      await http().post('/auth/forgot-password').send({ email }).expect(503);
    }
    await http()
      .post('/auth/reset-password')
      .send({ token: 'x', password: 'another long one' })
      .expect(503);
    const pages = [
      await http().get('/reset-password?token=x').expect(503),
      await http()
        .post('/reset-password')
        .type('form')
        .send({ token: 'x' })
        .expect(503),
    ];
    for (const { text } of pages) {
      expect(text).toContain('Chưa đặt lại được mật khẩu');
    }
  });
});
