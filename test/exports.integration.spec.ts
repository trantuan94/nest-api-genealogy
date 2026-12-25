import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createClient } from '@redis/client';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { extractText, getDocumentProxy } from 'unpdf';
import { strFromU8, unzipSync } from 'fflate';
import readWorkbook from 'read-excel-file/universal-single-thread';
import type { App } from 'supertest/types.js';
import writeWorkbook from 'write-excel-file/node';
import { AppModule } from '../src/app.module.js';
import type { Database } from '../src/database/database.js';
import { SHEET_COLUMNS } from '../src/imports/sheet-columns.js';
import { importTemplate } from '../src/imports/import-template.js';

type Auth = Record<string, string>;
type Rows = (string | null)[][];

describe('Exports (integration)', () => {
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

  const exportFile = async (auth = admin): Promise<Buffer> => {
    const { body } = await http()
      .get('/exports/excel')
      .set(auth)
      .responseType('blob')
      .expect(200);
    return body as Buffer;
  };

  const bookFile = async (query = '', auth = admin): Promise<Buffer> => {
    const { body } = await http()
      .get(`/exports/pdf${query}`)
      .set(auth)
      .responseType('blob')
      .expect(200);
    return body as Buffer;
  };

  const textOf = async (file: Buffer) => {
    const pdf = await getDocumentProxy(new Uint8Array(file));
    const { text } = await extractText(pdf, { mergePages: true });
    return text.replace(/\s+/g, ' ');
  };

  const sheetsOf = async (file: Buffer) =>
    Object.fromEntries(
      (await readWorkbook(file)).map(({ sheet, data }) => [
        sheet,
        data as Rows,
      ]),
    );

  const workbook = (rows: Rows) =>
    writeWorkbook(
      rows.map((row) =>
        row.map((value) => ({ value: value ?? undefined, type: String })),
      ),
      { sheet: 'Gia phả' },
    ).toBuffer();

  const send = (file: Buffer, query = '') =>
    http().post(`/imports${query}`).set(admin).attach('file', file, 'a.xlsx');

  /** The template's own example: two wives, a leap month, an adoption. */
  const importExample = async () => {
    const example = (await sheetsOf(await importTemplate()))['Ví dụ']!;
    await send(await workbook(example)).expect(201);
    return example;
  };

  /** The rows with each `P12` renamed, as if of people nobody has recorded. */
  const renamed = (rows: Rows, prefix: string): Rows =>
    rows.map((row, index) =>
      row
        .slice(0, SHEET_COLUMNS.length)
        .map((cell) =>
          index > 0 && cell && /^P\d+$/.test(cell)
            ? cell.replace('P', prefix)
            : cell,
        ),
    );

  it("is an editor's, and is never cached", async () => {
    await http().get('/exports/excel').expect(401);
    await http()
      .get('/exports/excel')
      .set(await as('member'))
      .expect(403);
    const { headers } = await http()
      .get('/exports/excel')
      .set(await as('editor'))
      .expect(200);
    expect(headers).toMatchObject({
      'cache-control': 'no-store',
      'content-type': expect.stringContaining('spreadsheetml.sheet'),
      'content-disposition': expect.stringMatching(
        /filename="gia-pha-\d{4}-\d\d-\d\d\.xlsx"/,
      ),
    });
  });

  it('gives an empty tree its sheets, ready to fill in', async () => {
    const sheets = await sheetsOf(await exportFile());
    expect(Object.keys(sheets)).toEqual(['Gia phả', 'Hôn nhân', 'Chi']);
    expect(sheets['Gia phả']![0]).toEqual([
      ...SHEET_COLUMNS.map(({ header }) => header),
      'Khác',
    ]);
  });

  it('keeps what an import takes: a tree made again from it is the same', async () => {
    await importExample();
    const first = (await sheetsOf(await exportFile()))['Gia phả']!;
    expect(first).toHaveLength(8);

    await db.execute(
      sql`truncate app.imports, app.revisions, app.events, app.union_children, app.unions, app.branches, app.reminder_deliveries, app.person_names, app.people`,
    );
    await send(await workbook(renamed(first, 'X'))).expect(201);
    const second = (await sheetsOf(await exportFile()))['Gia phả']!;

    const byName = (rows: Rows) => {
      const names = new Map(rows.map((row) => [row[0], row[2]]));
      return rows
        .slice(1)
        .map((row) => row.map((cell) => names.get(cell) ?? cell))
        .sort((a, b) => a[2]!.localeCompare(b[2]!));
    };
    expect(byName(second)).toEqual(byName(first));
  });

  it('is sent back without a word, but for the rows edited since', async () => {
    await importExample();
    const file = await exportFile();
    const { body: same } = await send(file, '?dryRun=true').expect(200);
    expect(same).toMatchObject({
      counts: { people: 0 },
      errors: [],
      warnings: [],
      duplicates: [],
    });

    const rows = (await sheetsOf(file))['Gia phả']!;
    const at = (header: string) => rows[0]!.indexOf(header);
    const child = rows.find((row) => row[at('Tên')] === 'Văn Cháu')!;
    child[at('Sinh')] = '6/8/1930';
    const added = rows[0]!.map(() => null) as (string | null)[];
    added[at('Mã')] = 'M1';
    added[at('Họ')] = 'Nguyễn';
    added[at('Tên')] = 'Văn Mới';
    added[at('Cha')] = child[at('Mã')]!;
    const { body } = await send(
      await workbook([...rows, added]),
      '?dryRun=true',
    ).expect(200);
    expect(body.counts.people).toBe(1);
    expect(
      body.warnings.filter((note: { code: string }) => note.code !== 'M1'),
    ).toMatchObject([
      { code: child[0], message: expect.stringContaining('(Sinh)') },
    ]);
  });

  it('lists the marriages and the branches, and locks both sheets', async () => {
    await importExample();
    const { rows: founders } = await db.execute<{ id: string; code: string }>(
      sql`select p.id, 'P' || p.number as code from app.people p
          join app.person_names n on n.person_id = p.id
          where n.value = 'Văn Trưởng' and n.is_primary`,
    );
    await http()
      .post('/branches')
      .set(admin)
      .send({ founderId: founders[0]!.id, name: 'Chi trưởng', order: 1 })
      .expect(201);
    const { rows: unions } = await db.execute<{ id: string }>(
      sql`select id from app.unions where partner_a_id = ${founders[0]!.id}`,
    );
    await http()
      .post(`/unions/${unions[0]!.id}/events`)
      .set(admin)
      .send({
        kind: 'marriage',
        date: { calendar: 'lunar', year: 1912 },
        place: 'Huế',
      })
      .expect(201);

    const file = await exportFile();
    const sheets = await sheetsOf(file);
    expect(sheets['Hôn nhân']!.slice(1).map((row) => row[3])).toEqual([
      'Trần Thị Cả',
      'Lê Thị Hai',
      'Phạm Thị Dâu',
    ]);
    expect(sheets['Hôn nhân']![3]).toEqual(
      expect.arrayContaining([founders[0]!.code, '1912 âm', 'Huế']),
    );
    expect(sheets['Chi']![1]!.slice(0, 5)).toEqual([
      'Chi trưởng',
      '1',
      `Nguyễn Văn Trưởng (${founders[0]!.code})`,
      null,
      '3',
    ]);

    const parts = unzipSync(file);
    const locked = [1, 2, 3].map((n) =>
      strFromU8(parts[`xl/worksheets/sheet${n}.xml`]!).includes(
        '<sheetProtection ',
      ),
    );
    expect(locked).toEqual([false, true, true]);
  });

  it('leaves the deleted out, but not those a branch reaches through them', async () => {
    await importExample();
    const idOf = async (name: string) => {
      const { rows } = await db.execute<{ id: string }>(
        sql`select person_id as id from app.person_names where value = ${name}`,
      );
      return rows[0]!.id;
    };
    await http()
      .post('/branches')
      .set(admin)
      .send({ founderId: await idOf('Văn Tổ'), name: 'Chi cả', order: 1 })
      .expect(201);
    const people = async () => {
      const sheets = await sheetsOf(await exportFile());
      return {
        names: sheets['Gia phả']!.slice(1).map((row) => row[2]),
        inBranch: sheets['Chi']![1]![4],
      };
    };
    expect(await people()).toMatchObject({ inBranch: '7' });
    await http()
      .delete(`/people/${await idOf('Văn Trưởng')}`)
      .set(admin)
      .expect((response) => expect(response.ok).toBe(true));
    const { names, inBranch } = await people();
    expect(names).toHaveLength(6);
    expect(names).not.toContain('Văn Trưởng');
    // His wife and his son are still of it.
    expect(inBranch).toBe('6');
  });

  it('writes a text that looks like a formula as text', async () => {
    await http()
      .post('/people')
      .set(admin)
      .send({
        surname: 'Nguyễn',
        names: [{ kind: 'birth', value: 'An', isPrimary: true }],
        notes: '=HYPERLINK("http://x")\u0001',
      })
      .expect(201);
    const file = await exportFile();
    const sheet = strFromU8(unzipSync(file)['xl/worksheets/sheet1.xml']!);
    expect(sheet).not.toContain('<f>');
    const [, row] = (await sheetsOf(file))['Gia phả']!;
    expect(row).toContain('=HYPERLINK("http://x")');
  });

  it('exports five thousand people in one go', async () => {
    const rows: Rows = [
      ['Mã', 'Họ', 'Tên', 'Giới tính', 'Đời', 'Cha', 'Sinh', 'Tiểu sử'],
      ...Array.from({ length: 5000 }, (_, i) => [
        `A${i}`,
        'Nguyễn',
        `Văn ${i}`,
        'Nam',
        i === 0 ? '1' : null,
        i === 0 ? null : `A${Math.floor((i - 1) / 3)}`,
        '1900',
        'Một đoạn tiểu sử. '.repeat(10),
      ]),
    ];
    await send(await workbook(rows)).expect(201);
    const file = await exportFile();
    const { body } = await send(file, '?dryRun=true').expect(200);
    expect(body).toMatchObject({ counts: { people: 0 }, warnings: [] });
  }, 60_000);

  describe('the book', () => {
    it("is every member's, and is never cached", async () => {
      await http().get('/exports/pdf').expect(401);
      const { headers } = await http()
        .get('/exports/pdf')
        .set(await as('member'))
        .expect(200);
      expect(headers).toMatchObject({
        'cache-control': 'no-store',
        'content-type': 'application/pdf',
        'content-disposition': expect.stringMatching(
          /filename="gia-pha-\d{4}-\d\d-\d\d\.pdf"/,
        ),
      });
    });

    it('refuses a paper, an orientation or a parameter it has not', async () => {
      for (const query of [
        'paper=A6',
        'orientation=upright',
        'branchId=1',
        'size=A4',
      ]) {
        await http().get(`/exports/pdf?${query}`).set(admin).expect(400);
      }
      await http()
        .get(`/exports/pdf?branchId=${crypto.randomUUID()}`)
        .set(admin)
        .expect(404);
    });

    it('tells the tree by generation, on the paper asked for', async () => {
      await importExample();
      const file = await bookFile('?paper=A3&orientation=landscape');
      const pdf = await getDocumentProxy(new Uint8Array(file));
      const { view } = await pdf.getPage(1);
      expect(view.map(Math.round)).toEqual([0, 0, 1191, 842]);
      const text = await textOf(file);
      expect(text).toContain('Đời thứ 1');
      expect(text).toContain('Văn Cháu');
      expect(text).toContain('Vợ thứ 2:');
      expect(text).toContain('Bảng tra tên');
    });

    it("never prints a living person's whereabouts, nor a note", async () => {
      await http()
        .post('/people')
        .set(admin)
        .send({
          surname: 'Nguyễn',
          names: [{ kind: 'birth', value: 'Văn Sống', isPrimary: true }],
          isLiving: true,
          hometown: 'SECRET',
          bio: 'SECRET',
          notes: 'SECRET',
          address: 'SECRET',
          contact: 'SECRET',
        })
        .expect(201);
      const text = await textOf(await bookFile());
      expect(text).toContain('Nguyễn Văn Sống');
      expect(text).not.toContain('SECRET');
    });

    it('keeps to one branch, and names it on the cover', async () => {
      await importExample();
      const { rows } = await db.execute<{ id: string }>(
        sql`insert into app.branches (name, founder_id)
            select 'Chi Trưởng', p.id from app.people p
              join app.person_names n on n.person_id = p.id
             where n.value = 'Văn Trưởng' and n.is_primary
            returning id`,
      );
      const all = await textOf(await bookFile());
      const text = await textOf(await bookFile(`?branchId=${rows[0]!.id}`));
      expect(text).toContain('GIA PHẢ Chi Trưởng');
      expect(text).toContain('Đời thứ 2');
      expect(all).toContain('Đời thứ 1');
      expect(text).not.toContain('Đời thứ 1');
    });

    it('prints five thousand people while others are answered', async () => {
      const rows: Rows = [
        ['Mã', 'Họ', 'Tên', 'Giới tính', 'Đời', 'Cha', 'Mất', 'Tiểu sử'],
        ...Array.from({ length: 5000 }, (_, i) => [
          `A${i}`,
          'Nguyễn',
          `Văn ${i}`,
          'Nam',
          i === 0 ? '1' : null,
          i === 0 ? null : `A${Math.floor((i - 1) / 3)}`,
          `${(i % 28) + 1}/${(i % 12) + 1}/1950 âm`,
          'Một đoạn tiểu sử. '.repeat(10),
        ]),
      ];
      await send(await workbook(rows)).expect(201);
      let longest = 0;
      let last = performance.now();
      const beat = setInterval(() => {
        const now = performance.now();
        longest = Math.max(longest, now - last);
        last = now;
      }, 5);
      const file = await bookFile();
      clearInterval(beat);
      expect(file.subarray(0, 5).toString()).toBe('%PDF-');
      expect(longest).toBeLessThan(2000);
    }, 60_000);
  });
});
