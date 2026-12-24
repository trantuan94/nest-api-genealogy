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

interface Account {
  id: string;
  auth: Record<string, string>;
}

/**
 * Kinship terms over the real tree: loaded from PostgreSQL with birth
 * orders and birth events, without the deleted, and from one's own person.
 */
describe('Kinship (integration)', () => {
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
    role: 'member' | 'editor' | 'admin',
    status: 'active' | 'pending' = 'active',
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

  const fields = (given: string, gender = 'male') => ({
    surname: 'Nguyễn',
    gender,
    names: [{ kind: 'birth', value: given, isPrimary: true }],
  });

  const post = async (path: string, body: object) =>
    (await http().post(path).set(editor.auth).send(body).expect(201)).body as {
      id: string;
      person: { id: string };
    };

  /** Tổ + Bà: Cả (1), Hai (2, female, + Rể: Cường), Ba (3); Cả: An. */
  const family = async () => {
    const to = await post('/people', { ...fields('Tổ'), generation: 1 });
    await post(`/people/${to.id}/spouses`, fields('Bà', 'female'));
    const ca = await post(`/people/${to.id}/children`, {
      ...fields('Cả'),
      birthOrder: 1,
    });
    const hai = await post(`/people/${to.id}/children`, {
      ...fields('Hai', 'female'),
      birthOrder: 2,
    });
    const ba = await post(`/people/${to.id}/children`, {
      ...fields('Ba'),
      birthOrder: 3,
    });
    const re = await post(`/people/${hai.person.id}/spouses`, fields('Rể'));
    const cuong = await post(
      `/people/${hai.person.id}/children`,
      fields('Cường'),
    );
    const an = await post(`/people/${ca.person.id}/children`, fields('An'));
    return {
      to: to.id,
      ca: ca.person.id,
      hai: hai.person.id,
      re: re.person.id,
      ba: ba.person.id,
      cuong: cuong.person.id,
      an: an.person.id,
    };
  };

  const kinship = async (a: string, b: string, who = member, status = 200) =>
    (await http().get(`/people/${a}/kinship/${b}`).set(who.auth).expect(status))
      .body as Record<string, unknown>;

  it('names the kin of the stored tree, with the path and the other way round', async () => {
    const f = await family();

    expect(await kinship(f.an, f.ba)).toEqual({
      term: 'chú',
      reciprocalTerm: 'cháu',
      ambiguous: false,
      generationDelta: 1,
      path: [
        { personId: f.an, relation: 'self' },
        { personId: f.ca, relation: 'parent' },
        { personId: f.to, relation: 'parent' },
        { personId: f.ba, relation: 'child' },
      ],
      description: 'con trai của bố của bố',
      otherPaths: [],
    });
    expect(await kinship(f.cuong, f.ca)).toMatchObject({ term: 'bác' });
    expect(await kinship(f.cuong, f.ba)).toMatchObject({ term: 'cậu' });
    expect(await kinship(f.cuong, f.an)).toMatchObject({ term: 'anh họ' });
    expect(await kinship(f.an, f.hai)).toMatchObject({ term: 'cô' });
  });

  it('gives the path with null terms past one marriage', async () => {
    const f = await family();
    const mai = await post(`/people/${f.an}/spouses`, fields('Mai', 'female'));
    // Rể's wife's nephew's wife: two marriages, no word for it.
    expect(await kinship(f.re, mai.person.id)).toMatchObject({
      term: null,
      reciprocalTerm: null,
      generationDelta: -1,
      path: [
        { personId: f.re, relation: 'self' },
        { personId: f.hai, relation: 'spouse' },
        { personId: f.to, relation: 'parent' },
        { personId: f.ca, relation: 'child' },
        { personId: f.an, relation: 'child' },
        { personId: mai.person.id, relation: 'spouse' },
      ],
    });
  });

  it('ranks siblings by their recorded births when no birth order is given', async () => {
    const to = await post('/people', { ...fields('Tổ'), generation: 1 });
    const first = await post(`/people/${to.id}/children`, fields('Một'));
    const second = await post(`/people/${to.id}/children`, fields('Hai'));
    for (const [id, year] of [
      [first.person.id, 1990],
      [second.person.id, 1985],
    ] as const) {
      await http()
        .post(`/people/${id}/events`)
        .set(editor.auth)
        .send({ kind: 'birth', date: { calendar: 'solar', year } })
        .expect(201);
    }
    expect(await kinship(first.person.id, second.person.id)).toMatchObject({
      term: 'anh',
      reciprocalTerm: 'em',
      ambiguous: false,
    });
  });

  it('ranks living same-year siblings by day for an editor, never for a member', async () => {
    const to = await post('/people', { ...fields('Tổ'), generation: 1 });
    const first = await post(`/people/${to.id}/children`, fields('Một'));
    const second = await post(`/people/${to.id}/children`, fields('Hai'));
    for (const [id, day] of [
      [first.person.id, 20],
      [second.person.id, 3],
    ] as const) {
      await http()
        .post(`/people/${id}/events`)
        .set(editor.auth)
        .send({
          kind: 'birth',
          date: { calendar: 'solar', year: 1990, month: 5, day },
        })
        .expect(201);
    }
    expect(
      await kinship(first.person.id, second.person.id, editor),
    ).toMatchObject({ term: 'anh', ambiguous: false });
    // A member sees the year alone, so the day must not decide the term.
    expect(
      await kinship(first.person.id, second.person.id, member),
    ).toMatchObject({ ambiguous: true });
  });

  it('neither ends at nor passes through a deleted person', async () => {
    const f = await family();
    await http().delete(`/people/${f.ca}`).set(admin.auth).expect(204);

    await kinship(f.an, f.ca, member, 404);
    expect(await kinship(f.an, f.to)).toEqual({
      term: null,
      reciprocalTerm: null,
      ambiguous: false,
      generationDelta: 0,
      path: [],
      description: '',
      otherPaths: [],
    });
  });

  it('refuses one person twice, an unknown person, a guest and a pending account', async () => {
    const f = await family();
    await kinship(f.an, f.an, member, 400);
    await kinship(f.an, crypto.randomUUID(), member, 404);
    await http().get(`/people/${f.an}/kinship/${f.ba}`).expect(401);
    const pending = await account('member', 'pending');
    await kinship(f.an, f.ba, pending, 403);
  });

  it('answers from your own person at /me/kinship, 409 while you are linked to none', async () => {
    const f = await family();
    const refused = await http()
      .get(`/me/kinship/${f.ba}`)
      .set(member.auth)
      .expect(409);
    expect(refused.body.errorCode).toBe('ACCOUNT_NOT_LINKED');

    await http()
      .put(`/users/${member.id}/person`)
      .set(editor.auth)
      .send({ personId: f.an })
      .expect(200);
    const { body } = await http()
      .get(`/me/kinship/${f.ba}`)
      .set(member.auth)
      .expect(200);
    expect(body).toMatchObject({ term: 'chú', reciprocalTerm: 'cháu' });
    await http().get(`/me/kinship/${f.an}`).set(member.auth).expect(400);
  });
});
