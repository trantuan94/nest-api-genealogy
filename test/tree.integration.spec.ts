import type { INestApplication } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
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

/**
 * The tree's shape on a real PostgreSQL: unions and children, the cycle
 * check, generations computed from the tree, the lineage suggestions, the
 * ancestor and descendant graphs, and the lock every structural write takes.
 */
describe('Family tree (integration)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let tokens: TokenService;
  let editor: Record<string, string>;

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
    address: `${given} street`,
    names: [{ kind: 'birth', value: given, isPrimary: true }],
  });

  const founder = async (generation = 1) =>
    (
      await http()
        .post('/people')
        .set(editor)
        .send({ ...fields('Tổ'), generation })
        .expect(201)
    ).body as { id: string };

  const addSpouse = async (id: string, body: object) =>
    (
      await http()
        .post(`/people/${id}/spouses`)
        .set(editor)
        .send(body)
        .expect(201)
    ).body as { person: Person; union: { id: string } };

  const addChild = async (id: string, body: object) =>
    (
      await http()
        .post(`/people/${id}/children`)
        .set(editor)
        .send(body)
        .expect(201)
    ).body as { person: Person; union: { id: string } };

  interface Person {
    id: string;
    lineage: string;
    generation: number | null;
  }

  const person = async (id: string) =>
    (await http().get(`/people/${id}`).set(editor).expect(200)).body as Person;

  /**
   * Founder (gen 1) + wife; their son + his wife and grandson; their
   * daughter + her husband (of another clan) and her child.
   */
  const family = async () => {
    const root = await founder();
    const wife = await addSpouse(root.id, fields('Bà', 'female'));
    const son = await addChild(root.id, fields('Con'));
    const daughter = await addChild(root.id, fields('Gái', 'female'));
    const sonWife = await addSpouse(son.person.id, fields('Dâu', 'female'));
    const grandson = await addChild(son.person.id, fields('Cháu'));
    const husband = await addSpouse(daughter.person.id, fields('Rể'));
    const daughterChild = await addChild(daughter.person.id, fields('Ngoại'));
    return {
      root,
      wife,
      son,
      daughter,
      sonWife,
      grandson,
      husband,
      daughterChild,
      parentsUnion: wife.union.id,
      sonUnion: sonWife.union.id,
    };
  };

  it('gives generations and lineages from the tree as people are added', async () => {
    const f = await family();

    expect(f.son.union.id).toBe(f.parentsUnion);
    expect(f.wife.person).toMatchObject({ lineage: 'spouse', generation: 1 });
    expect(f.son.person).toMatchObject({ lineage: 'member', generation: 2 });
    expect(f.daughter.person).toMatchObject({
      lineage: 'member',
      generation: 2,
    });
    expect(f.sonWife.person).toMatchObject({
      lineage: 'spouse',
      generation: 2,
    });
    expect(f.grandson.person).toMatchObject({
      lineage: 'member',
      generation: 3,
    });
    expect(f.husband.person).toMatchObject({
      lineage: 'spouse',
      generation: 2,
    });
    expect(f.daughterChild.person).toMatchObject({
      lineage: 'out',
      generation: 3,
    });
  });

  it("keeps the editor's lineage over the suggestion", async () => {
    const root = await founder();
    const { person: adopted } = await addChild(root.id, {
      ...fields('Nuôi'),
      lineage: 'out',
    });
    expect(adopted.lineage).toBe('out');
  });

  it("moves every generation below when a root's changes, recording each", async () => {
    const f = await family();

    const response = await http()
      .patch(`/people/${f.root.id}`)
      .set(editor)
      .send({ generation: 4 })
      .expect(200);

    expect((await person(f.grandson.person.id)).generation).toBe(6);
    expect((await person(f.wife.person.id)).generation).toBe(4);
    expect((await person(f.daughterChild.person.id)).generation).toBe(6);
    const { rows } = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from app.revisions
           where entity_type = 'person' and action = 'update'
             and request_id = ${response.headers['x-request-id']}`,
    );
    // The founder, then the seven below.
    expect(rows[0]!.n).toBe(8);
  });

  it('refuses a generation set by hand below a root', async () => {
    const f = await family();
    await http()
      .patch(`/people/${f.son.person.id}`)
      .set(editor)
      .send({ generation: 9 })
      .expect(409);
    await http()
      .patch(`/people/${f.root.id}`)
      .set(editor)
      .send({ generation: 0 })
      .expect(400);
  });

  it('refuses to make anyone their own ancestor', async () => {
    const f = await family();

    // The founder as his grandson's child, his son's child, his own child.
    const grandsonUnion = (
      await http()
        .post('/unions')
        .set(editor)
        .send({ partnerAId: f.grandson.person.id })
        .expect(201)
    ).body.id;
    for (const unionId of [grandsonUnion, f.sonUnion, f.parentsUnion]) {
      await http()
        .put(`/unions/${unionId}/children/${f.root.id}`)
        .set(editor)
        .send({})
        .expect(409);
    }
    // His wife too: an ancestor through the union's second partner.
    await http()
      .put(`/unions/${grandsonUnion}/children/${f.wife.person.id}`)
      .set(editor)
      .send({})
      .expect(409);
    // A partner who is a descendant of the union's children.
    const lone = await founder(3);
    const { union } = await addChild(lone.id, fields('Lẻ'));
    const grandchild = await addChild(
      (await http().get(`/unions/${union.id}`).set(editor)).body.children[0]
        .personId,
      fields('Chắt'),
    );
    await http()
      .patch(`/unions/${union.id}`)
      .set(editor)
      .send({ partnerBId: grandchild.person.id })
      .expect(409);
  });

  it('allows one union a person was born to, and adoption besides', async () => {
    const f = await family();
    const other = await founder(1);
    const otherUnion = (
      await http()
        .post('/unions')
        .set(editor)
        .send({ partnerAId: other.id })
        .expect(201)
    ).body.id;

    await http()
      .put(`/unions/${otherUnion}/children/${f.grandson.person.id}`)
      .set(editor)
      .send({ relation: 'birth' })
      .expect(409);
    await http()
      .put(`/unions/${otherUnion}/children/${f.grandson.person.id}`)
      .set(editor)
      .send({ relation: 'adopted', birthOrder: 2 })
      .expect(200)
      .expect(({ body }) =>
        expect(body.children).toEqual([
          {
            personId: f.grandson.person.id,
            relation: 'adopted',
            birthOrder: 2,
          },
        ]),
      );
    // The earliest of the two member parents: the other founder, generation 1.
    expect((await person(f.grandson.person.id)).generation).toBe(2);
  });

  it('keeps a union with children, and its history once it is gone', async () => {
    const f = await family();
    await http().delete(`/unions/${f.sonUnion}`).set(editor).expect(409);

    await http()
      .delete(`/unions/${f.sonUnion}/children/${f.grandson.person.id}`)
      .set(editor)
      .expect(204);
    await http()
      .delete(`/unions/${f.sonUnion}/children/${f.grandson.person.id}`)
      .set(editor)
      .expect(404);
    await http().delete(`/unions/${f.sonUnion}`).set(editor).expect(204);

    await http().get(`/unions/${f.sonUnion}`).set(editor).expect(404);
    const history = await http()
      .get(`/unions/${f.sonUnion}/history`)
      .set(editor)
      .expect(200);
    expect(history.body.data.map((r: { action: string }) => r.action)).toEqual([
      'delete',
      'update',
      'update',
      'create',
    ]);
    // Unlinked, the grandson is a root, keeping the generation he had.
    expect((await person(f.grandson.person.id)).generation).toBe(3);
    // And the son's wife, no longer anyone's partner, keeps hers.
    expect((await person(f.sonWife.person.id)).generation).toBe(2);
  });

  it('refuses a second union of one couple, whichever way round', async () => {
    const f = await family();
    await http()
      .post('/unions')
      .set(editor)
      .send({ partnerAId: f.wife.person.id, partnerBId: f.root.id })
      .expect(409);
    await http()
      .post('/unions')
      .set(editor)
      .send({ partnerAId: f.root.id, partnerBId: f.root.id })
      .expect(400);
  });

  it('records a missing partner once, never replacing one', async () => {
    const lone = await founder(2);
    const { union } = await addChild(lone.id, fields('Con'));
    const wife = (
      await http()
        .post('/people')
        .set(editor)
        .send({ ...fields('Vợ', 'female'), lineage: 'spouse' })
        .expect(201)
    ).body;

    await http()
      .patch(`/unions/${union.id}`)
      .set(editor)
      .send({ partnerBId: wife.id, order: 2 })
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({ partnerBId: wife.id, order: 2 }),
      );
    expect((await person(wife.id)).generation).toBe(2);
    await http()
      .patch(`/unions/${union.id}`)
      .set(editor)
      .send({ partnerBId: lone.id })
      .expect(409);
  });

  it('asks which union when a parent has several', async () => {
    const root = await founder();
    const first = await addSpouse(root.id, fields('Cả', 'female'));
    const second = await addSpouse(root.id, {
      ...fields('Lẽ', 'female'),
      order: 2,
    });
    const stranger = await founder();
    const strangerUnion = (
      await addSpouse(stranger.id, fields('Khác', 'female'))
    ).union.id;

    await http()
      .post(`/people/${root.id}/children`)
      .set(editor)
      .send(fields('Con'))
      .expect(400);
    await http()
      .post(`/people/${root.id}/children`)
      .set(editor)
      .send({ ...fields('Con'), unionId: strangerUnion })
      .expect(400);
    const { union } = await addChild(root.id, {
      ...fields('Con'),
      unionId: second.union.id,
    });
    expect(union.id).toBe(second.union.id);
    expect(first.union.id).not.toBe(second.union.id);
  });

  it('draws descendants with their partners, and ancestors, to the depth asked', async () => {
    const f = await family();
    const ids = (body: { people: { id: string }[] }) =>
      body.people.map((p) => p.id).sort();

    const down = await http()
      .get(`/people/${f.root.id}/descendants?depth=1`)
      .set(editor)
      .expect(200);
    expect(ids(down.body)).toEqual(
      [
        f.root.id,
        f.wife.person.id,
        f.son.person.id,
        f.daughter.person.id,
        f.sonWife.person.id,
        f.husband.person.id,
      ].sort(),
    );
    const parents = down.body.unions.find(
      (u: { id: string }) => u.id === f.parentsUnion,
    );
    expect(parents.children).toHaveLength(2);
    const sonUnion = down.body.unions.find(
      (u: { id: string }) => u.id === f.sonUnion,
    );
    expect(sonUnion.children).toEqual([]);

    const all = await http()
      .get(`/people/${f.root.id}/descendants`)
      .set(editor)
      .expect(200);
    expect(all.body.people).toHaveLength(8);

    const up = await http()
      .get(`/people/${f.grandson.person.id}/ancestors?depth=2`)
      .set(editor)
      .expect(200);
    expect(ids(up.body)).toEqual(
      [
        f.grandson.person.id,
        f.son.person.id,
        f.sonWife.person.id,
        f.root.id,
        f.wife.person.id,
      ].sort(),
    );
    await http()
      .get(`/people/${f.root.id}/descendants?depth=11`)
      .set(editor)
      .expect(400);
  });

  it("hides the living's whereabouts in a graph from a member, and leaves out the deleted", async () => {
    const f = await family();
    const member = await as('member');
    const admin = await as('admin');
    await http().delete(`/people/${f.son.person.id}`).set(admin).expect(204);

    const { body } = await http()
      .get(`/people/${f.root.id}/descendants`)
      .set(member)
      .expect(200);

    expect(body.people.every((p: object) => !('address' in p))).toBe(true);
    const shown = body.people.map((p: { id: string }) => p.id);
    expect(shown).not.toContain(f.son.person.id);
    // Not passed through either: the son's child is out of reach.
    expect(shown).not.toContain(f.grandson.person.id);
    expect(shown).toContain(f.daughterChild.person.id);
  });

  it('lets a member read the tree and not change it', async () => {
    const f = await family();
    const member = await as('member');
    await http().get(`/unions/${f.parentsUnion}`).set(member).expect(200);
    await http()
      .post('/unions')
      .set(member)
      .send({ partnerAId: f.root.id })
      .expect(403);
    await http()
      .post(`/people/${f.root.id}/children`)
      .set(member)
      .send(fields('Con'))
      .expect(403);
    await http()
      .put(`/unions/${f.parentsUnion}/children/${f.grandson.person.id}`)
      .set(member)
      .send({})
      .expect(403);
  });

  it('lets only one of two links that together close a loop through', async () => {
    const a = await founder();
    const b = await founder();
    const unionOf = async (id: string) =>
      (
        await http()
          .post('/unions')
          .set(editor)
          .send({ partnerAId: id })
          .expect(201)
      ).body.id as string;
    const [ua, ub] = [await unionOf(a.id), await unionOf(b.id)];

    const gate = new Client({ connectionString: process.env.DATABASE_URL });
    await gate.connect();
    try {
      await gate.query('begin');
      await gate.query('select pg_advisory_xact_lock(hashtext($1))', [
        'tree:structure',
      ]);
      // b as a's child, a as b's child: each alone is fine.
      const links = [
        http().put(`/unions/${ua}/children/${b.id}`).set(editor).send({}),
        http().put(`/unions/${ub}/children/${a.id}`).set(editor).send({}),
      ].map((r) => r.then((response) => response.status));
      for (const deadline = Date.now() + 5_000; ;) {
        const { rows } = await db.execute<{ waiting: number }>(
          sql`select count(*)::int as waiting from pg_stat_activity
               where datname = current_database() and wait_event_type = 'Lock'`,
        );
        if (rows[0]!.waiting >= 2) break;
        if (Date.now() > deadline) throw new Error('the links never waited');
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await gate.query('commit');
      expect((await Promise.all(links)).sort((x, y) => x - y)).toEqual([
        200, 409,
      ]);
    } finally {
      await gate.end();
    }
  });

  it('records the names someone has when their generation moves, just changed or not', async () => {
    const root = await founder();
    const { person: son } = await addChild(root.id, fields('Con'));

    // Someone else renames the son, their change not committed yet.
    const gate = new Client({ connectionString: process.env.DATABASE_URL });
    await gate.connect();
    try {
      await gate.query('begin');
      await gate.query('select 1 from app.people where id = $1 for update', [
        son.id,
      ]);
      await gate.query(
        `update app.person_names set value = 'Mới' where person_id = $1`,
        [son.id],
      );
      const moved = http()
        .patch(`/people/${root.id}`)
        .set(editor)
        .send({ generation: 5 })
        .then((response) => response.status);
      for (const deadline = Date.now() + 5_000; ;) {
        const { rows } = await db.execute<{ waiting: number }>(
          sql`select count(*)::int as waiting from pg_stat_activity
               where datname = current_database() and wait_event_type = 'Lock'`,
        );
        if (rows[0]!.waiting >= 1) break;
        if (Date.now() > deadline) throw new Error('the change never waited');
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await gate.query('commit');
      expect(await moved).toBe(200);
    } finally {
      await gate.end();
    }

    const { rows } = await db.execute<Record<'before' | 'after', object>>(
      sql`select before, after from app.revisions
          where entity_id = ${son.id} order by id desc limit 1`,
    );
    expect(rows[0]).toMatchObject({
      before: { generation: 2, names: [{ value: 'Mới' }] },
      after: { generation: 6, names: [{ value: 'Mới' }] },
    });
  });

  it.each([
    ['right after', false],
    ['at the same moment', true],
  ])(
    'leaves the same tree when someone is deleted %s they are linked',
    async (_, atOnce) => {
      const root = await founder();
      const { body: wife } = await http()
        .post('/people')
        .set(editor)
        .send({ ...fields('Bà', 'female'), lineage: 'spouse' })
        .expect(201);
      const link = async () =>
        (
          await http()
            .post('/unions')
            .set(editor)
            .send({ partnerAId: root.id, partnerBId: wife.id })
            .expect(201)
        ).body.id as string;

      let union: string;
      if (atOnce) {
        const gate = new Client({ connectionString: process.env.DATABASE_URL });
        await gate.connect();
        try {
          await gate.query('begin');
          await gate.query(
            'update app.people set deleted_at = now() where id = $1',
            [wife.id],
          );
          const linking = link();
          // Whether or not the link waits for the delete, it is under way.
          await new Promise((resolve) => setTimeout(resolve, 300));
          await gate.query('commit');
          union = await linking;
        } finally {
          await gate.end();
        }
      } else {
        union = await link();
        await http()
          .delete(`/people/${wife.id}`)
          .set(await as('admin'))
          .expect(204);
      }

      const { rows } = await db.execute<{ id: string }>(
        sql`select u.id, p.generation, p.deleted_at is not null as deleted
            from app.unions u join app.people p on p.id = u.partner_b_id`,
      );
      expect(rows).toEqual([{ id: union, generation: 1, deleted: true }]);
      const { person: child } = await addChild(root.id, fields('Con'));
      expect(child.generation).toBe(2);
    },
  );

  it('answers a new lineage with the generation it gives', async () => {
    const root = await founder();
    const { person: wife } = await addSpouse(root.id, {
      ...fields('Bà', 'female'),
      lineage: 'member',
    });
    expect(wife.generation).toBeNull();
    const { body } = await http()
      .patch(`/people/${wife.id}`)
      .set(editor)
      .send({ lineage: 'spouse' })
      .expect(200);
    expect(body).toMatchObject({ lineage: 'spouse', generation: 1 });
  });

  it('links nobody deleted', async () => {
    const root = await founder();
    const gone = await founder();
    await http()
      .delete(`/people/${gone.id}`)
      .set(await as('admin'))
      .expect(204);
    const { body: union } = await http()
      .post('/unions')
      .set(editor)
      .send({ partnerAId: root.id })
      .expect(201);
    const partner = { partnerBId: gone.id };
    for (const link of [
      http()
        .post('/unions')
        .send({ partnerAId: root.id, ...partner }),
      http().patch(`/unions/${union.id}`).send(partner),
      http().put(`/unions/${union.id}/children/${gone.id}`).send({}),
      http().post(`/people/${gone.id}/children`).send(fields('Con')),
      http().post(`/people/${gone.id}/spouses`).send(fields('Bà', 'female')),
    ]) {
      await link.set(editor).expect(404);
    }
  });
});
