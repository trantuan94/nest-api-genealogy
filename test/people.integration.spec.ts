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
 * The people of the tree, through the real routes, guards and policies, on a
 * real PostgreSQL: who reads and writes what, the sensitive fields, the
 * search, soft delete, and the revisions every write leaves.
 */
describe('People (integration)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let tokens: TokenService;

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
  });

  afterAll(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());

  /** An account of `role`, and a bearer header for it. */
  const as = async (role: 'member' | 'editor' | 'admin', status = 'active') => {
    const { rows } = await db.execute<{ id: string }>(
      sql`insert into app.users (email, password_hash, display_name, role, status)
          values (${`${role}-${crypto.randomUUID()}@example.com`}, 'x', ${role},
                  ${role}, ${status})
          returning id`,
    );
    const { accessToken } = await tokens.issue(rows[0]!.id, {
      method: 'password',
    });
    return {
      id: rows[0]!.id,
      auth: { Authorization: `Bearer ${accessToken}` },
    };
  };

  const AN = {
    surname: 'Nguyễn',
    gender: 'male',
    generation: 5,
    hometown: 'Hà Tĩnh',
    address: '12 Hàng Bạc, Hà Nội',
    contact: '0900 000 000',
    names: [
      { kind: 'birth', value: 'Văn An', hanValue: '文安', isPrimary: true },
      { kind: 'common', value: 'Cả An' },
    ],
  };

  const create = async (
    auth: Record<string, string>,
    body: object = AN,
  ): Promise<{ id: string } & Record<string, unknown>> => {
    const { body: created } = await http()
      .post('/people')
      .set(auth)
      .send(body)
      .expect(201);
    return created;
  };

  const revisionsOf = async (id: string) =>
    (
      await db.execute<{
        action: string;
        actor_id: string;
        request_id: string | null;
        before: Record<string, unknown> | null;
        after: Record<string, unknown> | null;
      }>(
        sql`select action, actor_id, request_id, before, after
            from app.revisions where entity_id = ${id} order by id`,
      )
    ).rows;

  it('adds a person with its names, and records who did it in which request', async () => {
    const editor = await as('editor');

    const response = await http()
      .post('/people')
      .set(editor.auth)
      .send(AN)
      .expect(201);

    expect(response.body).toMatchObject({
      surname: 'Nguyễn',
      fullName: 'Nguyễn Văn An',
      gender: 'male',
      lineage: 'member',
      generation: 5,
      isLiving: true,
      address: AN.address,
      deletedAt: null,
      names: [
        { kind: 'birth', value: 'Văn An', hanValue: '文安', isPrimary: true },
        { kind: 'common', value: 'Cả An', hanValue: null, isPrimary: false },
      ],
    });
    const [revision, ...more] = await revisionsOf(response.body.id);
    expect(more).toEqual([]);
    expect(revision).toMatchObject({
      action: 'create',
      actor_id: editor.id,
      request_id: response.headers['x-request-id'],
      before: null,
      after: { fullName: 'Nguyễn Văn An', address: AN.address },
    });
  });

  it.each([
    ['no name', { ...AN, names: [] }],
    ['no primary name', { ...AN, names: [{ kind: 'birth', value: 'An' }] }],
    [
      'two primary names',
      {
        ...AN,
        names: [
          { kind: 'birth', value: 'An', isPrimary: true },
          { kind: 'common', value: 'Cả', isPrimary: true },
        ],
      },
    ],
    ['generation 0', { ...AN, generation: 0 }],
    ['an unknown field', { ...AN, birthday: '1900-01-01' }],
    ['a blank surname', { ...AN, surname: '  ' }],
  ])('refuses a person with %s', async (_, body) => {
    const editor = await as('editor');
    await http().post('/people').set(editor.auth).send(body).expect(400);
    const { rows } = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from app.people`,
    );
    expect(rows[0]!.n).toBe(0);
  });

  it('lets members read, editors write and admins delete, and nobody without a token', async () => {
    const [member, editor, admin, waiting] = await Promise.all([
      as('member'),
      as('editor'),
      as('admin'),
      as('member', 'pending'),
    ]);
    const { id } = await create(editor.auth);

    await http().get('/people').expect(401);
    await http().get(`/people/${id}`).set(member.auth).expect(200);
    await http()
      .get('/people')
      .set(waiting.auth)
      .expect(403)
      .expect(({ body }) => expect(body.errorCode).toBe('ACCOUNT_PENDING'));
    await http().post('/people').set(member.auth).send(AN).expect(403);
    await http()
      .patch(`/people/${id}`)
      .set(member.auth)
      .send({ hometown: 'Nghệ An' })
      .expect(403);
    for (const who of [member, editor]) {
      await http().delete(`/people/${id}`).set(who.auth).expect(403);
    }
    await http().delete(`/people/${id}`).set(admin.auth).expect(204);
  });

  it("hides a living person's address and contact from a member, and only from a member", async () => {
    const member = await as('member');
    const editor = await as('editor');
    const { id } = await create(editor.auth);

    const asMember = await http().get(`/people/${id}`).set(member.auth);
    expect(asMember.body).not.toHaveProperty('address');
    expect(asMember.body).not.toHaveProperty('contact');
    expect(asMember.body.hometown).toBe('Hà Tĩnh');
    const listed = await http().get('/people').set(member.auth);
    expect(listed.body.data[0]).not.toHaveProperty('address');
    const history = await http().get(`/people/${id}/history`).set(member.auth);
    expect(history.body.data[0].after).not.toHaveProperty('address');
    expect(JSON.stringify(history.body)).not.toContain('Hàng Bạc');
    expect(JSON.stringify(history.body)).not.toContain('0900');

    const asEditor = await http().get(`/people/${id}`).set(editor.auth);
    expect(asEditor.body).toMatchObject({
      address: AN.address,
      contact: AN.contact,
    });

    await http()
      .patch(`/people/${id}`)
      .set(editor.auth)
      .send({ isLiving: false })
      .expect(200);
    await http()
      .get(`/people/${id}`)
      .set(member.auth)
      .expect(({ body }) => expect(body.address).toBe(AN.address));
  });

  it('shows the notes on a person, living or dead, to editors only', async () => {
    const member = await as('member');
    const editor = await as('editor');
    const NOTES = 'Theo lời kể, chưa kiểm chứng';
    const { id } = await create(editor.auth, { ...AN, notes: NOTES });

    for (const isLiving of [true, false]) {
      await http()
        .patch(`/people/${id}`)
        .set(editor.auth)
        .send({ isLiving, bio: `Tiểu sử ${isLiving}` })
        .expect(200);
      for (const path of [
        '/people',
        `/people/${id}`,
        `/people/${id}/history`,
      ]) {
        const asMember = await http().get(path).set(member.auth).expect(200);
        expect(asMember.text).not.toContain('"notes"');
        expect(asMember.text).toContain('Tiểu sử');
        const asEditor = await http().get(path).set(editor.auth).expect(200);
        expect(asEditor.text).toContain(NOTES);
      }
    }
  });

  it('finds a person by any name, with or without the surname, and by Hán characters', async () => {
    const editor = await as('editor');
    const { id } = await create(editor.auth);
    await create(editor.auth, {
      surname: 'Trần',
      generation: 4,
      names: [{ kind: 'birth', value: 'Thị Bình', isPrimary: true }],
    });

    for (const term of [
      'nguyễn văn an',
      'Văn An',
      'cả an',
      '文安',
      'An',
      'An Nguyễn',
      'nguyen an',
      'Ng',
    ]) {
      const { body } = await http()
        .get('/people')
        .query({ searchKey: term })
        .set(editor.auth)
        .expect(200);
      expect(body.data.map((p: { id: string }) => p.id)).toEqual([id]);
    }
    for (const term of ['%', '_', 'Lê']) {
      const { body } = await http()
        .get('/people')
        .query({ searchKey: term })
        .set(editor.auth);
      expect(body.total).toBe(0);
    }
  });

  describe('accents in a search', () => {
    const named = (surname: string, ...values: string[]) => ({
      surname,
      generation: 4,
      names: values.map((value, i) => ({
        kind: i === 0 ? 'birth' : 'common',
        value,
        isPrimary: i === 0,
      })),
    });

    const find = async (auth: Record<string, string>, term: string) => {
      const { body } = await http()
        .get('/people')
        .query({ searchKey: term, limit: 100 })
        .set(auth)
        .expect(200);
      return (body.data as { fullName: string }[])
        .map((p) => p.fullName)
        .sort();
    };

    it('takes the accents off a word typed without them, and keeps those typed', async () => {
      const editor = await as('editor');
      for (const person of [
        named('Lê', 'Văn Lân'),
        named('Lê', 'Văn Lan'),
        named('Đặng', 'Thị Hà'),
        named('Đàm', 'Thị Hạ'),
      ]) {
        await create(editor.auth, person);
      }

      const cases: [string, string[]][] = [
        ['lan', ['Lê Văn Lan', 'Lê Văn Lân']],
        ['LAN', ['Lê Văn Lan', 'Lê Văn Lân']],
        ['Lân', ['Lê Văn Lân']],
        ['lân', ['Lê Văn Lân']],
        ['dang', ['Đặng Thị Hà']],
        ['Đặng', ['Đặng Thị Hà']],
        // đ is a mark: whoever types it means it, and the tone too.
        ['Đang', []],
        ['ha', ['Đàm Thị Hạ', 'Đặng Thị Hà']],
        ['Hà', ['Đặng Thị Hà']],
        // Word by word, in any order.
        ['ha dang', ['Đặng Thị Hà']],
        ['Thị Đặng', ['Đặng Thị Hà']],
        ['dang Hà', ['Đặng Thị Hà']],
        ['dang Hạ', []],
        // At the start of a word only: "an" is not in Lan, nor "ang" in Đặng.
        ['an', []],
        ['ang', []],
        ['Lâ', ['Lê Văn Lân']],
      ];
      for (const [term, expected] of cases) {
        expect(await find(editor.auth, term), term).toEqual(expected);
      }
    });

    it('finds the words of a term in one name, never across two', async () => {
      const editor = await as('editor');
      await create(editor.auth, named('Nguyễn', 'Văn An', 'Cả Tý'));

      expect(await find(editor.auth, 'ca ty')).toEqual(['Nguyễn Văn An']);
      expect(await find(editor.auth, 'nguyen ty')).toEqual(['Nguyễn Văn An']);
      expect(await find(editor.auth, 'an ty')).toEqual([]);
    });

    it('keeps names in NFC, so a name typed decomposed is found as written', async () => {
      const editor = await as('editor');
      const decomposed = 'Nguyê\u0303n';
      const created = await create(editor.auth, {
        ...named(decomposed, 'Va\u0306n An'),
        names: [
          {
            kind: 'birth',
            value: 'Va\u0306n An',
            hanValue: '文安',
            isPrimary: true,
          },
        ],
      });

      expect(created.surname).toBe('Nguyễn');
      expect(created.fullName).toBe('Nguyễn Văn An');
      expect(await find(editor.auth, 'Nguyễn Văn')).toEqual(['Nguyễn Văn An']);
      expect(await find(editor.auth, `${decomposed} An`)).toEqual([
        'Nguyễn Văn An',
      ]);
    });

    it('folds every Vietnamese vowel, đ and Đ in one place', async () => {
      const { rows } = await db.execute<{ folded: string }>(
        sql`select app.fold(${'Đặng Ưng Ỷ Ễ Ậ Ờ ỡ ữ ÀÁẢÃẠ đ'}) as folded`,
      );
      expect(rows[0]!.folded).toBe('dang ung y e a o o u aaaaa d');
    });

    it('searches 5,000 people quickly, with no index', async () => {
      const editor = await as('editor');
      await db.execute(
        sql`with p as (
              insert into app.people (surname, generation)
              select 'Nguyễn', 5 from generate_series(1, 5000)
              returning id)
            insert into app.person_names (person_id, kind, value, is_primary, position)
            select id, 'birth', 'Văn Tý', true, 0 from p`,
      );

      const started = performance.now();
      const { body } = await http()
        .get('/people')
        .query({ searchKey: 'nguyen van ty' })
        .set(editor.auth)
        .expect(200);
      const took = performance.now() - started;

      expect(body.total).toBe(5000);
      expect(took).toBeLessThan(2000);
    });
  });

  it('gives each person a code of their own, which finds them and is never given again', async () => {
    const editor = await as('editor');
    const admin = await as('admin');
    const first = await create(editor.auth);
    const second = await create(editor.auth);
    const numberOf = (person: Record<string, unknown>) =>
      Number(/^P(\d+)$/.exec(person.code as string)?.[1]);
    expect(numberOf(second)).toBeGreaterThan(numberOf(first));

    const find = async (term: string) => {
      const { body } = await http()
        .get('/people')
        .query({ searchKey: term })
        .set(editor.auth)
        .expect(200);
      return body.data.map((p: { id: string }) => p.id);
    };
    expect(await find(first.code as string)).toEqual([first.id]);
    expect(await find((second.code as string).toLowerCase())).toEqual([
      second.id,
    ]);
    // A bare number is not a code.
    expect(await find(String(numberOf(first)))).toEqual([]);

    await http().delete(`/people/${second.id}`).set(admin.auth).expect(204);
    expect(await find(second.code as string)).toEqual([]);
    const third = await create(editor.auth);
    expect(numberOf(third)).toBeGreaterThan(numberOf(second));

    await http()
      .post('/people')
      .set(editor.auth)
      .send({ ...AN, code: 'P1' })
      .expect(400);
    await http()
      .patch(`/people/${first.id}`)
      .set(editor.auth)
      .send({ code: 'P1' })
      .expect(400);
    expect((await revisionsOf(first.id))[0]!.after).toMatchObject({
      code: first.code,
    });
  });

  it('lists by generation, filtered by generation and lineage', async () => {
    const editor = await as('editor');
    const person = (surname: string, generation: number, lineage = 'member') =>
      create(editor.auth, {
        surname,
        generation,
        lineage,
        names: [{ kind: 'birth', value: 'X', isPrimary: true }],
      });
    await person('Bảy', 7);
    await person('Ba', 3);
    await person('Năm', 5, 'spouse');

    const all = await http().get('/people').set(editor.auth).expect(200);
    expect(all.body.data.map((p: { surname: string }) => p.surname)).toEqual([
      'Ba',
      'Năm',
      'Bảy',
    ]);
    const fifth = await http()
      .get('/people?generation=5')
      .set(editor.auth)
      .expect(200);
    expect(fifth.body.total).toBe(1);
    const spouses = await http()
      .get('/people?lineage=spouse')
      .set(editor.auth)
      .expect(200);
    expect(spouses.body.data[0].surname).toBe('Năm');
    await http().get('/people?generation=0').set(editor.auth).expect(400);
  });

  it('records each change with the person before and after, and nothing for no change', async () => {
    const editor = await as('editor');
    const { id } = await create(editor.auth);

    await http()
      .patch(`/people/${id}`)
      .set(editor.auth)
      .send({ hometown: 'Nghệ An' })
      .expect(200)
      .expect(({ body }) => expect(body.hometown).toBe('Nghệ An'));
    await http()
      .patch(`/people/${id}`)
      .set(editor.auth)
      .send({ hometown: 'Nghệ An' })
      .expect(200);
    await http()
      .put(`/people/${id}/names`)
      .set(editor.auth)
      .send({ names: [{ kind: 'taboo', value: 'Văn Bình', isPrimary: true }] })
      .expect(200)
      .expect(({ body }) => expect(body.fullName).toBe('Nguyễn Văn Bình'));

    const revisions = await revisionsOf(id);
    expect(revisions.map((r) => r.action)).toEqual([
      'create',
      'update',
      'update',
    ]);
    expect(revisions[1]).toMatchObject({
      before: { hometown: 'Hà Tĩnh' },
      after: { hometown: 'Nghệ An' },
    });
    expect(revisions[2]!.after!.names).toEqual([
      { kind: 'taboo', value: 'Văn Bình', hanValue: null, isPrimary: true },
    ]);

    const history = await http()
      .get(`/people/${id}/history`)
      .set(editor.auth)
      .expect(200);
    expect(history.body).toMatchObject({ total: 3 });
    expect(history.body.data[0]).toMatchObject({
      action: 'update',
      actor: { id: editor.id, displayName: 'editor' },
    });
  });

  it('chains the revisions of two changes made at once: each before is the other after', async () => {
    const editor = await as('editor');
    const { id } = await create(editor.auth);
    const gate = new Client({ connectionString: process.env.DATABASE_URL });
    await gate.connect();
    try {
      await gate.query('begin');
      await gate.query('select 1 from app.people where id = $1 for update', [
        id,
      ]);
      const patches = ['Nghệ An', 'Thanh Hóa'].map((hometown) =>
        http()
          .patch(`/people/${id}`)
          .set(editor.auth)
          .send({ hometown })
          .then((r) => r.status),
      );
      // Asked outside the gate's transaction, which would see one snapshot.
      for (const deadline = Date.now() + 5_000; ;) {
        const { rows } = await db.execute<{ waiting: number }>(
          sql`select count(*)::int as waiting from pg_stat_activity
               where datname = current_database() and wait_event_type = 'Lock'`,
        );
        if (rows[0]!.waiting >= 2) break;
        if (Date.now() > deadline) throw new Error('the writes never waited');
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await gate.query('commit');
      expect(await Promise.all(patches)).toEqual([200, 200]);
    } finally {
      await gate.end();
    }

    const [, first, second] = await revisionsOf(id);
    expect(second!.before).toEqual(first!.after);
  });

  it('writes no change whose revision cannot be written', async () => {
    const editor = await as('editor');
    const { id } = await create(editor.auth);
    await db.execute(
      sql`alter table app.revisions add constraint no_updates check (action <> 'update') not valid`,
    );
    try {
      await http()
        .patch(`/people/${id}`)
        .set(editor.auth)
        .send({ hometown: 'Nghệ An' })
        .expect(500);
    } finally {
      await db.execute(
        sql`alter table app.revisions drop constraint no_updates`,
      );
    }
    await http()
      .get(`/people/${id}`)
      .set(editor.auth)
      .expect(({ body }) => expect(body.hometown).toBe('Hà Tĩnh'));
  });

  it('never changes or removes a revision', async () => {
    const editor = await as('editor');
    const { id } = await create(editor.auth);

    await expect(
      db.execute(
        sql`update app.revisions set actor_id = null where entity_id = ${id}`,
      ),
    ).rejects.toThrow();
    await expect(
      db.execute(sql`delete from app.revisions where entity_id = ${id}`),
    ).rejects.toThrow();
    expect(await revisionsOf(id)).toHaveLength(1);
  });

  it('deletes softly, keeping the history, and lets only an admin see and restore', async () => {
    const editor = await as('editor');
    const admin = await as('admin');
    const { id } = await create(editor.auth);

    await http().delete(`/people/${id}`).set(admin.auth).expect(204);

    await http().get(`/people/${id}`).set(admin.auth).expect(404);
    await http()
      .patch(`/people/${id}`)
      .set(editor.auth)
      .send({ hometown: 'Nghệ An' })
      .expect(404);
    await http().delete(`/people/${id}`).set(admin.auth).expect(404);
    await http()
      .get('/people')
      .set(editor.auth)
      .expect(({ body }) => expect(body.total).toBe(0));
    await http().get('/people?deleted=true').set(editor.auth).expect(403);
    await http()
      .get('/people?deleted=true')
      .set(admin.auth)
      .expect(200)
      .expect(({ body }) => expect(body.data[0].id).toBe(id));
    await http().get(`/people/${id}/history`).set(editor.auth).expect(404);
    await http().post(`/people/${id}/restore`).set(editor.auth).expect(403);

    await http()
      .post(`/people/${id}/restore`)
      .set(admin.auth)
      .expect(200)
      .expect(({ body }) => expect(body.deletedAt).toBeNull());
    await http().post(`/people/${id}/restore`).set(admin.auth).expect(409);
    await http()
      .post(`/people/${crypto.randomUUID()}/restore`)
      .set(admin.auth)
      .expect(404);

    const history = await http()
      .get(`/people/${id}/history`)
      .set(admin.auth)
      .expect(200);
    expect(history.body.data.map((r: { action: string }) => r.action)).toEqual([
      'restore',
      'delete',
      'create',
    ]);
    expect(history.body.data[1].after).toBeNull();
  });

  it('refuses a malformed id with 400 and an unknown one with 404', async () => {
    const editor = await as('editor');
    await http().get('/people/not-a-uuid').set(editor.auth).expect(400);
    await http()
      .get(`/people/${crypto.randomUUID()}`)
      .set(editor.auth)
      .expect(404);
  });
});
