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

type Role = 'member' | 'editor' | 'admin';
type Status = 'active' | 'pending' | 'disabled';

interface Account {
  id: string;
  auth: Record<string, string>;
}

/**
 * Linked accounts on a real PostgreSQL: linking and unlinking, on approval
 * too, the person's history, who sees the link, deleting a linked person,
 * and an account's own change to its person.
 */
describe('Linked accounts (integration)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let tokens: TokenService;
  let admin: Account;
  let editor: Account;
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
    await app.init();
    db = app.get<Database>(getDrizzleToken());
    tokens = app.get(TokenService);
  });

  beforeEach(async () => {
    await db.execute(
      sql`truncate app.reminder_deliveries, app.revisions, app.branches, app.events, app.union_children, app.unions, app.person_names, app.people, app.users, app.refresh_tokens`,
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
    admin = await account('admin');
    editor = await account('editor');
    member = await account('member');
  });

  afterAll(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());

  const account = async (
    role: Role,
    status: Status = 'active',
  ): Promise<Account> => {
    const { rows } = await db.execute<{ id: string }>(
      sql`insert into app.users (email, password_hash, display_name, role, status)
          values (${`${role}-${crypto.randomUUID()}@example.com`}, 'x', ${role}, ${role}, ${status})
          returning id`,
    );
    const id = rows[0]!.id;
    const { accessToken } = await tokens.issue(id, { method: 'password' });
    return { id, auth: { Authorization: `Bearer ${accessToken}` } };
  };

  const person = async (given: string, extra: object = {}) =>
    (
      await http()
        .post('/people')
        .set(editor.auth)
        .send({
          surname: 'Nguyễn',
          names: [{ kind: 'birth', value: given, isPrimary: true }],
          address: `${given}'s address`,
          ...extra,
        })
        .expect(201)
    ).body.id as string;

  const link = (accountId: string, personId: string, by = editor) =>
    http().put(`/users/${accountId}/person`).set(by.auth).send({ personId });

  const personIdOf = async (who: Account) =>
    (await http().get('/auth/me').set(who.auth).expect(200)).body.personId as
      string | null;

  const historyOf = async (personId: string) =>
    (
      await http()
        .get(`/people/${personId}/history`)
        .set(editor.auth)
        .expect(200)
    ).body.data as {
      action: string;
      actor: { id: string } | null;
      before: Record<string, unknown> | null;
      after: Record<string, unknown> | null;
    }[];

  describe('linking', () => {
    it('links an account to a person, shown by /auth/me and recorded in the history', async () => {
      const an = await person('An');
      expect(await personIdOf(member)).toBeNull();

      const { body } = await link(member.id, an).expect(200);
      expect(body).toMatchObject({ id: an, accountId: member.id });
      expect(await personIdOf(member)).toBe(an);

      const [latest] = await historyOf(an);
      expect(latest).toMatchObject({
        action: 'update',
        actor: { id: editor.id },
        before: { accountId: null },
        after: { accountId: member.id },
      });
    });

    it('shows the link to an editor and never to a member, in a person or its history', async () => {
      const an = await person('An');
      await link(member.id, an).expect(200);

      const asEditor = await http()
        .get(`/people/${an}`)
        .set(editor.auth)
        .expect(200);
      expect(asEditor.body.accountId).toBe(member.id);

      const asMember = await http()
        .get(`/people/${an}`)
        .set(member.auth)
        .expect(200);
      expect(asMember.body).not.toHaveProperty('accountId');

      const history = await http()
        .get(`/people/${an}/history`)
        .set(member.auth)
        .expect(200);
      expect(history.body.data.length).toBeGreaterThan(0);
      for (const entry of history.body.data) {
        expect(entry.after ?? {}).not.toHaveProperty('accountId');
        expect(entry.before ?? {}).not.toHaveProperty('accountId');
      }
    });

    it('changes nothing, and records nothing, when the pair is linked again', async () => {
      const an = await person('An');
      await link(member.id, an).expect(200);
      const before = (await historyOf(an)).length;
      await link(member.id, an).expect(200);
      expect(await historyOf(an)).toHaveLength(before);
    });

    it('refuses a person or an account already linked to someone else', async () => {
      const an = await person('An');
      const binh = await person('Bình');
      const other = await account('member');
      await link(member.id, an).expect(200);

      await link(other.id, an).expect(409);
      await link(member.id, binh).expect(409);
      expect(await personIdOf(member)).toBe(an);
      expect(await personIdOf(other)).toBeNull();
    });

    it('links one account to one person when two links race for it', async () => {
      const an = await person('An');
      const binh = await person('Bình');

      const statuses = (
        await Promise.all([link(member.id, an), link(member.id, binh)])
      ).map((response) => response.status);

      expect(statuses.sort((a, b) => a - b)).toEqual([200, 409]);
      const { rows } = await db.execute<{ n: number }>(
        sql`select count(*)::int as n from app.people where account_id = ${member.id}`,
      );
      expect(rows[0]!.n).toBe(1);
    });

    it('links only a live, living person to an existing account', async () => {
      const dead = await person('Cố', { isLiving: false });
      const gone = await person('Mất');
      await http().delete(`/people/${gone}`).set(admin.auth).expect(204);
      const an = await person('An');

      await link(member.id, dead).expect(400);
      await link(member.id, gone).expect(404);
      await link(crypto.randomUUID(), an).expect(404);
      await link(member.id, crypto.randomUUID()).expect(404);
    });

    it("is an editor's: a member may not link, nor unlink", async () => {
      const an = await person('An');
      await link(member.id, an, member).expect(403);
      await http()
        .delete(`/users/${member.id}/person`)
        .set(member.auth)
        .expect(403);
    });
  });

  describe('unlinking', () => {
    it('unlinks, recorded in the history, and answers the same for an account linked to none', async () => {
      const an = await person('An');
      await link(member.id, an).expect(200);

      await http()
        .delete(`/users/${member.id}/person`)
        .set(editor.auth)
        .expect(204);
      expect(await personIdOf(member)).toBeNull();
      expect((await historyOf(an))[0]).toMatchObject({
        before: { accountId: member.id },
        after: { accountId: null },
      });

      await http()
        .delete(`/users/${member.id}/person`)
        .set(editor.auth)
        .expect(204);
      await http()
        .delete(`/users/${crypto.randomUUID()}/person`)
        .set(editor.auth)
        .expect(404);
    });

    it('unlinks a person when it is deleted, and a restore does not link it again', async () => {
      const an = await person('An');
      await link(member.id, an).expect(200);

      await http().delete(`/people/${an}`).set(admin.auth).expect(204);
      expect(await personIdOf(member)).toBeNull();

      await http().post(`/people/${an}/restore`).set(admin.auth).expect(200);
      expect(await personIdOf(member)).toBeNull();
      // Free to be linked again, to anyone.
      await link(member.id, await person('Bình')).expect(200);
    });

    it('keeps a linked person linked when they die', async () => {
      const an = await person('An');
      await link(member.id, an).expect(200);
      await http()
        .patch(`/people/${an}`)
        .set(editor.auth)
        .send({ isLiving: false })
        .expect(200);
      expect(await personIdOf(member)).toBe(an);
    });
  });

  describe('approving a registration', () => {
    it('approves and links in one step', async () => {
      const pending = await account('member', 'pending');
      const an = await person('An');

      const { body } = await http()
        .post(`/pending-accounts/${pending.id}/approve`)
        .set(editor.auth)
        .send({ personId: an })
        .expect(200);
      expect(body).toMatchObject({ status: 'active', personId: an });
      expect(await personIdOf(pending)).toBe(an);
      expect((await historyOf(an))[0]).toMatchObject({
        actor: { id: editor.id },
        after: { accountId: pending.id },
      });
    });

    it('answers a null personId when approved without a person', async () => {
      const pending = await account('member', 'pending');
      const { body } = await http()
        .post(`/pending-accounts/${pending.id}/approve`)
        .set(editor.auth)
        .send({})
        .expect(200);
      expect(body).toMatchObject({ status: 'active', personId: null });
    });

    it('leaves the account pending when the person cannot be linked', async () => {
      const pending = await account('member', 'pending');
      const dead = await person('Cố', { isLiving: false });
      const taken = await person('An');
      await link(member.id, taken).expect(200);

      for (const [personId, status] of [
        [dead, 400],
        [taken, 409],
        [crypto.randomUUID(), 404],
      ] as const) {
        await http()
          .post(`/pending-accounts/${pending.id}/approve`)
          .set(editor.auth)
          .send({ personId })
          .expect(status);
      }
      const { rows } = await db.execute<{ status: string }>(
        sql`select status from app.users where id = ${pending.id}`,
      );
      expect(rows[0]!.status).toBe('pending');
    });
  });

  describe('/me/person', () => {
    it('answers 409 ACCOUNT_NOT_LINKED to an account linked to no person', async () => {
      for (const call of [
        http().get('/me/person'),
        http().patch('/me/person').send({ bio: 'x' }),
      ]) {
        const { body } = await call.set(member.auth).expect(409);
        expect(body.errorCode).toBe('ACCOUNT_NOT_LINKED');
      }
    });

    it('lets the account read and change its own whereabouts, hometown and bio, recorded with it as actor', async () => {
      const an = await person('An');
      await link(member.id, an).expect(200);

      const own = await http().get('/me/person').set(member.auth).expect(200);
      expect(own.body).toMatchObject({ id: an, address: "An's address" });

      const { body } = await http()
        .patch('/me/person')
        .set(member.auth)
        .send({
          address: 'Hà Nội',
          contact: '0900',
          hometown: 'Nam Định',
          bio: 'Kỹ sư',
        })
        .expect(200);
      expect(body).toMatchObject({
        address: 'Hà Nội',
        contact: '0900',
        hometown: 'Nam Định',
        bio: 'Kỹ sư',
      });
      expect((await historyOf(an))[0]).toMatchObject({
        actor: { id: member.id },
        after: { address: 'Hà Nội' },
      });
    });

    it('keeps the notes on it from a member, not from an editor', async () => {
      const an = await person('An', { notes: 'Chưa kiểm chứng' });
      const binh = await person('Bình', { notes: 'Chưa kiểm chứng' });
      await link(member.id, an).expect(200);
      await link(editor.id, binh).expect(200);

      const asMember = [
        await http().get('/me/person').set(member.auth).expect(200),
        await http()
          .patch('/me/person')
          .set(member.auth)
          .send({ bio: 'Kỹ sư' })
          .expect(200),
      ];
      for (const { body } of asMember) {
        expect(body).not.toHaveProperty('notes');
        expect(body).toMatchObject({ id: an, accountId: member.id });
      }
      const own = await http().get('/me/person').set(editor.auth).expect(200);
      expect(own.body.notes).toBe('Chưa kiểm chứng');
    });

    it("hides from another member who made an account's own change, which would give the link away", async () => {
      const an = await person('An');
      await link(member.id, an).expect(200);
      await http()
        .patch('/me/person')
        .set(member.auth)
        .send({ bio: 'Kỹ sư' })
        .expect(200);

      const other = await account('member');
      const asMember = await http()
        .get(`/people/${an}/history`)
        .set(other.auth)
        .expect(200);
      expect(asMember.body.data.length).toBeGreaterThan(0);
      for (const entry of asMember.body.data) {
        expect(entry).not.toHaveProperty('actor');
      }
      expect((await historyOf(an))[0]).toMatchObject({
        actor: { id: member.id },
      });
    });

    it('refuses anything but those fields', async () => {
      await link(member.id, await person('An')).expect(200);
      for (const patch of [
        { surname: 'Trần' },
        { isLiving: false },
        { lineage: 'out' },
        { accountId: null },
        {},
      ]) {
        await http()
          .patch('/me/person')
          .set(member.auth)
          .send(patch)
          .expect(400);
      }
    });

    it('stops at the unlink: a change after it is refused', async () => {
      await link(member.id, await person('An')).expect(200);
      await http()
        .delete(`/users/${member.id}/person`)
        .set(editor.auth)
        .expect(204);
      await http()
        .patch('/me/person')
        .set(member.auth)
        .send({ bio: 'x' })
        .expect(409);
    });

    it('is closed to a pending account', async () => {
      const pending = await account('member', 'pending');
      const { body } = await http()
        .get('/me/person')
        .set(pending.auth)
        .expect(403);
      expect(body.errorCode).toBe('ACCOUNT_PENDING');
    });
  });
});
