import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createClient } from '@redis/client';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import writeWorkbook from 'write-excel-file/node';
import { AppModule } from '../src/app.module.js';
import type { Database } from '../src/database/database.js';
import { type ColumnKey, headerOf } from '../src/imports/sheet-columns.js';

type Row = Partial<Record<ColumnKey, string>>;
type Auth = Record<string, string>;

const FAMILY: Row[] = [
  { code: 'A1', name: 'Văn Tổ', gender: 'Nam', generation: '1', dead: 'x' },
  {
    code: 'A2',
    surname: 'Trần',
    name: 'Thị Bà',
    gender: 'Nữ',
    spouseOf: 'A1',
    death: '15/3/1920 âm',
  },
  {
    code: 'A3',
    name: 'Văn Con',
    gender: 'Nam',
    father: 'A1',
    mother: 'A2',
    birthOrder: '1',
    birth: '1890',
    death: '1960',
    taboo: 'Phúc Con',
  },
];

const workbook = (rows: Row[]) => {
  const keys = [
    ...new Set<ColumnKey>([
      'code',
      'surname',
      'name',
      ...rows.flatMap((row) => Object.keys(row) as ColumnKey[]),
    ]),
  ];
  return writeWorkbook(
    [
      keys.map((key) => ({ value: headerOf(key) })),
      ...rows.map((row) => {
        const full: Row = { surname: 'Nguyễn', ...row };
        return keys.map((key) => ({ value: full[key], type: String }));
      }),
    ],
    { sheet: 'Gia phả' },
  ).toBuffer();
};

describe('Imports (integration)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let tokens: TokenService;
  let admin: Auth;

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
      sql`truncate app.imports, app.reminder_deliveries, app.revisions, app.branches, app.events, app.union_children, app.unions, app.person_names, app.people, app.users, app.refresh_tokens`,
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
    admin = await as('admin');
  });

  afterAll(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());

  const as = async (role: 'member' | 'editor' | 'admin'): Promise<Auth> => {
    const { rows } = await db.execute<{ id: string }>(
      sql`insert into app.users (email, password_hash, display_name, role, status)
          values (${`${role}-${crypto.randomUUID()}@example.com`}, 'x', ${role},
                  ${role}, 'active')
          returning id`,
    );
    const { accessToken } = await tokens.issue(rows[0]!.id, {
      method: 'password',
    });
    return { Authorization: `Bearer ${accessToken}` };
  };

  const send = async (rows: Row[], query = '', auth = admin) =>
    http()
      .post(`/imports${query}`)
      .set(auth)
      .attach('file', await workbook(rows), 'Gia phả họ Nguyễn.xlsx');

  /** The import of `rows`, and its people's ids and codes by file code. */
  const imported = async (rows: Row[]) => {
    const { status, body } = await send(rows);
    expect(status).toBe(201);
    const people = body.people as {
      code: string;
      id: string;
      personCode: string;
    }[];
    return {
      id: body.id as string,
      idOf: (code: string) => people.find((p) => p.code === code)!.id,
      codeOf: (code: string) => people.find((p) => p.code === code)!.personCode,
    };
  };

  const undo = (id: string) => http().post(`/imports/${id}/undo`).set(admin);

  const count = async (
    table: 'people' | 'unions' | 'events' | 'imports' | 'revisions',
    where = sql`true`,
  ) => {
    const { rows } = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from ${sql.identifier('app')}.${sql.identifier(table)} where ${where}`,
    );
    return rows[0]!.n;
  };

  /** The live people and all that ties them, to tell the tree is as it was. */
  const treeNow = async () => {
    const { rows } = await db.execute<Record<string, unknown>>(sql`
      select
        (select json_agg(p order by p.id) from (select id, generation, is_living from app.people where deleted_at is null) p) as people,
        (select json_agg(u order by u.id) from (select id, partner_a_id, partner_b_id, "order" from app.unions) u) as unions,
        (select json_agg(c order by c.child_id, c.union_id) from app.union_children c) as children,
        (select json_agg(e order by e.id) from (select id, person_id, union_id, kind from app.events) e) as events`);
    return rows[0];
  };

  it("is an admin's alone, the template too", async () => {
    for (const role of ['member', 'editor'] as const) {
      const auth = await as(role);
      expect((await send(FAMILY, '', auth)).status).toBe(403);
      await http().get('/imports').set(auth).expect(403);
      await http().get('/imports/template').set(auth).expect(403);
    }
    await http().get('/imports/template').expect(401);
    const { headers } = await http()
      .get('/imports/template')
      .set(admin)
      .expect(200);
    expect(headers['content-type']).toContain('spreadsheetml.sheet');
    expect(headers['content-disposition']).toContain('gia-pha.xlsx');
  });

  it('says what a file would do, and writes nothing', async () => {
    const { status, body } = await send(FAMILY, '?dryRun=true');
    expect(status).toBe(200);
    expect(body).toMatchObject({
      counts: { people: 3, unions: 1, events: 3 },
      errors: [],
      warnings: [],
      duplicates: [],
    });
    expect(body.people[1]).toMatchObject({
      row: 3,
      code: 'A2',
      fullName: 'Trần Thị Bà',
      lineage: 'spouse',
      generation: 1,
      isLiving: false,
      dates: { birth: null, death: 'ngày 15 tháng 3 năm 1920 âm lịch' },
    });
    for (const table of ['people', 'unions', 'imports', 'revisions'] as const) {
      expect(await count(table)).toBe(0);
    }
  });

  it('adds the people, their unions and events, each with its revision', async () => {
    const { idOf, codeOf } = await imported(FAMILY);

    const { body: child } = await http()
      .get(`/people/${idOf('A3')}`)
      .set(admin)
      .expect(200);
    expect(child).toMatchObject({
      code: codeOf('A3'),
      fullName: 'Nguyễn Văn Con',
      generation: 2,
      lineage: 'member',
      isLiving: false,
    });
    expect(child.names).toHaveLength(2);
    // Numbered in the file's order.
    const numbers = ['A1', 'A2', 'A3'].map((code) =>
      Number(codeOf(code).slice(1)),
    );
    expect(numbers).toEqual([numbers[0], numbers[0]! + 1, numbers[0]! + 2]);

    const { body: tree } = await http()
      .get(`/people/${idOf('A1')}/descendants`)
      .set(admin)
      .expect(200);
    expect(tree.unions).toMatchObject([
      {
        partnerAId: idOf('A1'),
        partnerBId: idOf('A2'),
        children: [{ personId: idOf('A3'), relation: 'birth', birthOrder: 1 }],
      },
    ]);

    // One revision each, none a correction of another.
    expect(await count('revisions', sql`entity_type = 'person'`)).toBe(3);
    expect(await count('revisions', sql`entity_type = 'union'`)).toBe(1);
    expect(await count('revisions', sql`entity_type = 'event'`)).toBe(3);
    expect(await count('revisions', sql`action <> 'create'`)).toBe(0);
    const { rows } = await db.execute<{ after: { children: unknown[] } }>(
      sql`select after from app.revisions where entity_type = 'union'`,
    );
    expect(rows[0]!.after.children).toHaveLength(1);

    const { body: list } = await http().get('/imports').set(admin).expect(200);
    expect(list.data).toMatchObject([
      {
        fileName: 'Gia phả họ Nguyễn.xlsx',
        people: 3,
        actor: { displayName: 'admin' },
        undoneAt: null,
      },
    ]);
    expect(list.data[0]).not.toHaveProperty('created');
  });

  it('writes nothing of a file with an error, and lists them all', async () => {
    const { status, body } = await send([
      ...FAMILY,
      { code: 'A4', name: 'Văn Lỗi', father: 'A9', birth: '31/2/1900' },
    ]);
    expect(status).toBe(400);
    expect(body).toMatchObject({
      errorCode: 'IMPORT_INVALID',
      errors: [
        { row: 5, code: 'A4', column: 'Sinh' },
        { row: 5, code: 'A4', column: 'Cha' },
      ],
    });
    expect(await count('people')).toBe(0);
  });

  it('blames no one for what a cell it could not read would have said', async () => {
    const { body } = await send(
      [
        { code: 'A1', name: 'Văn Tổ', gender: 'Nam', generation: 'một' },
        { code: 'A2', name: 'Văn Con', father: 'A1', generation: '2' },
      ],
      '?dryRun=true',
    );
    expect(body.errors).toMatchObject([{ row: 2, column: 'Đời' }]);
    expect(body.people).toHaveLength(2);
  });

  it('refuses what is not a workbook, none, or one too large', async () => {
    const post = () => http().post('/imports').set(admin);
    const { body } = await post()
      .attach('file', Buffer.from('Mã,Họ'), 'a.csv')
      .expect(400);
    expect(body.errorCode).toBe('IMPORT_UNREADABLE');
    await post().expect(400);
    await post()
      .attach('file', Buffer.alloc(5 * 1024 * 1024 + 1), 'a.xlsx')
      .expect(413);
  });

  it('refuses the same file twice unless told the people are others', async () => {
    await imported(FAMILY);
    const again = await send(FAMILY);
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({
      errorCode: 'IMPORT_DUPLICATES',
      duplicates: [{ row: 4, code: 'A3' }],
    });
    expect(await count('people')).toBe(3);
    expect((await send(FAMILY, '?confirmDuplicates=true')).status).toBe(201);
    expect(await count('people')).toBe(6);
  });

  it('adds to the people of the tree without changing them', async () => {
    const first = await imported(FAMILY);
    const { idOf } = await imported([
      {
        code: 'B1',
        name: 'Văn Út',
        father: first.codeOf('A1'),
        mother: first.codeOf('A2'),
        birthOrder: '2',
      },
      { code: 'B2', name: 'Thị Dâu', spouseOf: first.codeOf('A3') },
    ]);
    const { body: tree } = await http()
      .get(`/people/${first.idOf('A1')}/descendants`)
      .set(admin)
      .expect(200);
    expect(tree.unions).toHaveLength(2);
    const parents = tree.unions.find(
      (union: { partnerAId: string }) => union.partnerAId === first.idOf('A1'),
    );
    expect(
      parents.children.map((child: { personId: string }) => child.personId),
    ).toEqual([first.idOf('A3'), idOf('B1')]);
    // The union that gained a child says so in its history.
    const { rows } = await db.execute<{
      before: { children: unknown[] };
      after: { children: unknown[] };
    }>(
      sql`select before, after from app.revisions where entity_type = 'union' and action = 'update'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.before.children).toHaveLength(1);
    expect(rows[0]!.after.children).toHaveLength(2);
    expect(
      await count(
        'revisions',
        sql`entity_type = 'person' and action = 'update'`,
      ),
    ).toBe(0);
  });

  it('undoes an import whole, leaving the tree as it was', async () => {
    const first = await imported(FAMILY);
    const before = await treeNow();
    const second = await imported([
      {
        code: 'B1',
        name: 'Văn Út',
        father: first.codeOf('A1'),
        mother: first.codeOf('A2'),
        birthOrder: '2',
        birth: '1895',
      },
      { code: 'B2', name: 'Thị Dâu', spouseOf: first.codeOf('A3') },
    ]);

    const { body } = await undo(second.id).expect(200);
    expect(body).toMatchObject({
      people: 2,
      undoneAt: expect.any(String),
      undoneBy: { displayName: 'admin' },
    });
    expect(await treeNow()).toEqual(before);
    await undo(second.id).expect(409);
    // An event, a union and two people.
    expect(await count('revisions', sql`action = 'delete'`)).toBe(4);

    // Kept, out of the tree; restored, linked to nobody.
    const url = `/people/${second.idOf('B1')}`;
    await http().get(url).set(admin).expect(404);
    await http().post(`${url}/restore`).set(admin).expect(200);
    const { body: restored } = await http()
      .get(`${url}/ancestors`)
      .set(admin)
      .expect(200);
    expect(restored.unions).toEqual([]);

    // The second is out of the way: the first can be undone in its turn.
    await http().delete(url).set(admin).expect(204);
    await undo(first.id).expect(200);
    expect(await count('people', sql`deleted_at is null`)).toBe(0);
    expect(await count('unions')).toBe(0);
    expect(await count('events')).toBe(0);
  });

  it('answers 404 to undoing an import there is not', async () => {
    await undo(crypto.randomUUID()).expect(404);
    await undo('x').expect(400);
  });

  type Imported = Awaited<ReturnType<typeof imported>>;
  it.each<[string, string, (family: Imported) => Promise<unknown>]>([
    [
      'a person changed',
      'A3',
      ({ idOf }) =>
        http()
          .patch(`/people/${idOf('A3')}`)
          .set(admin)
          .send({ bio: 'Mới' })
          .expect(200),
    ],
    [
      'a person deleted',
      'A3',
      ({ idOf }) =>
        http()
          .delete(`/people/${idOf('A3')}`)
          .set(admin)
          .expect(204),
    ],
    [
      'an event added',
      'A1',
      ({ idOf }) =>
        http()
          .post(`/people/${idOf('A1')}/events`)
          .set(admin)
          .send({ kind: 'birth', date: { calendar: 'solar', year: 1860 } })
          .expect(201),
    ],
    [
      'a child added to one of them',
      'A3',
      ({ idOf }) =>
        http()
          .post(`/people/${idOf('A3')}/children`)
          .set(admin)
          .send({
            surname: 'Nguyễn',
            names: [{ kind: 'birth', value: 'Văn Cháu', isPrimary: true }],
          })
          .expect(201),
    ],
    [
      'a later import linked to one of them',
      'A3',
      ({ codeOf }) =>
        imported([{ code: 'B1', name: 'Văn Cháu', father: codeOf('A3') }]),
    ],
    [
      'a branch founded by one of them',
      'A3',
      ({ idOf }) =>
        http()
          .post('/branches')
          .set(admin)
          .send({ name: 'Chi hai', founderId: idOf('A3') })
          .expect(201),
    ],
  ])('refuses to undo after %s', async (_, code, change) => {
    const family = await imported(FAMILY);
    await change(family);
    const before = await treeNow();
    const { body } = await undo(family.id).expect(409);
    expect(body).toMatchObject({
      errorCode: 'IMPORT_CHANGED',
      people: expect.arrayContaining([family.codeOf(code)]),
    });
    expect(await treeNow()).toEqual(before);
  });

  it('refuses to undo after a child is ranked otherwise or taken out', async () => {
    for (const change of ['rank', 'unlink'] as const) {
      const { body } = await send(FAMILY, '?confirmDuplicates=true');
      const child = body.people[2].id as string;
      const { body: tree } = await http()
        .get(`/people/${child}/ancestors`)
        .set(admin)
        .expect(200);
      const url = `/unions/${tree.unions[0].id}/children/${child}`;
      if (change === 'rank') {
        await http().put(url).set(admin).send({ birthOrder: 3 }).expect(200);
      } else {
        await http().delete(url).set(admin).expect(204);
      }
      await undo(body.id).expect(409);
    }
  });

  it('imports and undoes five thousand people', async () => {
    const rows: Row[] = Array.from({ length: 5000 }, (_, i) => ({
      code: `A${i + 1}`,
      name: `Văn ${i + 1}`,
      gender: 'Nam',
      ...(i === 0
        ? { generation: '1' }
        : {
            father: `A${Math.ceil(i / 3)}`,
            birthOrder: `${((i - 1) % 3) + 1}`,
          }),
      birth: '1900',
      death: '10/2/1950 âm',
    }));
    const { status, body } = await send(rows);
    expect(status).toBe(201);
    expect(body.counts).toEqual({ people: 5000, unions: 1667, events: 10000 });
    await undo(body.id).expect(200);
    expect(await count('people', sql`deleted_at is null`)).toBe(0);
  }, 60_000);
});
