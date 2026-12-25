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

/**
 * Branches on a real PostgreSQL: membership and nesting computed from the
 * tree, the founder rules, and the founder's row lock against a delete.
 */
describe('Branches (integration)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let tokens: TokenService;
  let editor: Record<string, string>;
  let member: Record<string, string>;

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
    editor = await as('editor');
    member = await as('member');
  });

  afterAll(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());

  const as = async (role: 'member' | 'editor' | 'admin') => {
    const { rows } = await db.execute<{ id: string }>(
      sql`insert into app.users (email, password_hash, display_name, role, status)
          values (${`${role}-${crypto.randomUUID()}@example.com`}, 'x', ${role}, ${role}, 'active')
          returning id`,
    );
    const { accessToken } = await tokens.issue(rows[0]!.id, {
      method: 'password',
    });
    return { Authorization: `Bearer ${accessToken}` };
  };

  const fields = (given: string, gender = 'male') => ({
    surname: 'Nguyễn',
    gender,
    names: [{ kind: 'birth', value: given, isPrimary: true }],
  });

  const post = async (path: string, body: object) =>
    (await http().post(path).set(editor).send(body).expect(201)).body as {
      id: string;
      person: { id: string };
    };

  /** R + W: son S (+ SW: grandson G), daughter D (+ H: child DC). */
  const family = async () => {
    const root = await post('/people', { ...fields('Tổ'), generation: 1 });
    const wife = await post(
      `/people/${root.id}/spouses`,
      fields('Bà', 'female'),
    );
    const son = await post(`/people/${root.id}/children`, fields('Con'));
    const daughter = await post(
      `/people/${root.id}/children`,
      fields('Gái', 'female'),
    );
    const sonWife = await post(
      `/people/${son.person.id}/spouses`,
      fields('Dâu', 'female'),
    );
    const grandson = await post(
      `/people/${son.person.id}/children`,
      fields('Cháu'),
    );
    const husband = await post(
      `/people/${daughter.person.id}/spouses`,
      fields('Rể'),
    );
    const daughterChild = await post(
      `/people/${daughter.person.id}/children`,
      fields('Ngoại'),
    );
    return {
      root: root.id,
      wife: wife.person.id,
      son: son.person.id,
      daughter: daughter.person.id,
      sonWife: sonWife.person.id,
      grandson: grandson.person.id,
      husband: husband.person.id,
      daughterChild: daughterChild.person.id,
    };
  };

  const found = (founderId: string, name: string, status = 201, extra = {}) =>
    http()
      .post('/branches')
      .set(editor)
      .send({ founderId, name, ...extra })
      .expect(status);

  const idsIn = async (branch: string) =>
    (
      (
        await http()
          .get(`/people?branch=${branch}&limit=100`)
          .set(member)
          .expect(200)
      ).body.data as { id: string }[]
    )
      .map((person) => person.id)
      .sort();

  it('computes who belongs where from the tree, nested, and follows it', async () => {
    const f = await family();
    const top = await found(f.root, 'Chi tổng');
    const second = await found(f.daughter, 'Chi hai', 201, { order: 2 });
    const first = await found(f.son, 'Chi một', 201, { order: 1 });

    const { body } = await http().get('/branches').set(member).expect(200);
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({
      id: top.body.id,
      parentId: null,
      memberCount: 7,
      founder: {
        id: f.root,
        code: expect.stringMatching(/^P\d+$/),
        fullName: 'Nguyễn Tổ',
      },
    });
    expect(
      body[0].branches.map((b: { id: string; memberCount: number }) => [
        b.id,
        b.memberCount,
      ]),
    ).toEqual([
      [first.body.id, 3],
      [second.body.id, 2],
    ]);

    expect(await idsIn(top.body.id)).toEqual(
      [
        f.root,
        f.wife,
        f.son,
        f.daughter,
        f.sonWife,
        f.grandson,
        f.husband,
      ].sort(),
    );
    expect(await idsIn(first.body.id)).toEqual(
      [f.son, f.sonWife, f.grandson].sort(),
    );

    const branchOf = async (id: string) =>
      (await http().get(`/people/${id}`).set(member).expect(200)).body.branchId;
    expect(await branchOf(f.grandson)).toBe(first.body.id);
    expect(await branchOf(f.husband)).toBe(second.body.id);
    expect(await branchOf(f.wife)).toBe(top.body.id);
    expect(await branchOf(f.daughterChild)).toBeNull();

    // A person taken out of the tree is counted and listed nowhere.
    await http()
      .delete(`/people/${f.grandson}`)
      .set(await as('admin'))
      .expect(204);
    expect(
      (await http().get(`/branches/${first.body.id}`).set(member).expect(200))
        .body,
    ).toMatchObject({ parentId: top.body.id, memberCount: 2 });
    expect(await idsIn(first.body.id)).toEqual([f.son, f.sonWife].sort());

    // A deleted branch hands its people to the one it nested in.
    await http().delete(`/branches/${first.body.id}`).set(editor).expect(204);
    expect(await branchOf(f.son)).toBe(top.body.id);
    await http().get(`/people?branch=${first.body.id}`).set(member).expect(404);
  });

  it('is founded only by a lineage member in the tree, once', async () => {
    const f = await family();
    await found(f.daughterChild, 'Ngoại', 400);
    await found(f.husband, 'Rể', 400);
    await found(crypto.randomUUID(), 'Không ai', 400);
    await found(f.son, 'Chi một');
    await found(f.son, 'Chi một lần nữa', 409);
    await http()
      .delete(`/people/${f.grandson}`)
      .set(await as('admin'))
      .expect(204);
    await found(f.grandson, 'Đã xoá', 400);
    await http()
      .post('/branches')
      .set(member)
      .send({ founderId: f.root, name: 'Chi' })
      .expect(403);
  });

  it('keeps a founder in the tree and in the lineage while the branch stands', async () => {
    const f = await family();
    const branch = await found(f.son, 'Chi một');
    const admin = await as('admin');
    await http().delete(`/people/${f.son}`).set(admin).expect(409);
    await http()
      .patch(`/people/${f.son}`)
      .set(editor)
      .send({ lineage: 'out' })
      .expect(409);
    // Anything else of theirs changes freely.
    await http()
      .patch(`/people/${f.son}`)
      .set(editor)
      .send({ hometown: 'Huế' })
      .expect(200);

    await http().delete(`/branches/${branch.body.id}`).set(editor).expect(204);
    await http().delete(`/people/${f.son}`).set(admin).expect(204);
  });

  it('renames and reorders, never re-founds, and keeps its history', async () => {
    const f = await family();
    const branch = await found(f.son, 'Chi một');
    const id = branch.body.id as string;
    await http()
      .patch(`/branches/${id}`)
      .set(editor)
      .send({ founderId: f.root })
      .expect(400);
    await http()
      .patch(`/branches/${id}`)
      .set(editor)
      .send({ name: 'Chi trưởng', order: 1 })
      .expect(200);
    await http()
      .patch(`/branches/${id}`)
      .set(editor)
      .send({ name: 'Chi trưởng' })
      .expect(200);
    await http()
      .patch(`/branches/${id}`)
      .set(member)
      .send({ name: 'x' })
      .expect(403);
    await http().delete(`/branches/${id}`).set(editor).expect(204);
    await http().get(`/branches/${id}`).set(member).expect(404);

    const history = await http()
      .get(`/branches/${id}/history`)
      .set(member)
      .expect(200);
    expect(history.body.data.map((r: { action: string }) => r.action)).toEqual([
      'delete',
      'update',
      'create',
    ]);
    expect(history.body.data[1].after).toMatchObject({
      name: 'Chi trưởng',
      order: 1,
      founderId: f.son,
    });
  });

  it('takes turns on the founder: a branch founded as the person is deleted, one wins', async () => {
    const admin = await as('admin');
    const outcomes = await Promise.all(
      Array.from({ length: 5 }, async (_, index) => {
        const person = await post('/people', fields(`Người ${index}`));
        const [founding, deleting] = await Promise.all([
          http()
            .post('/branches')
            .set(editor)
            .send({ founderId: person.id, name: 'Chi' }),
          http().delete(`/people/${person.id}`).set(admin),
        ]);
        return [founding.status, deleting.status];
      }),
    );
    for (const outcome of outcomes) {
      expect([
        [201, 409],
        [400, 204],
      ]).toContainEqual(outcome);
    }
  });
});
