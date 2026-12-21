import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { integer, pgSchema, text, uuid } from 'drizzle-orm/pg-core';
import { Pool } from 'pg';
import { envSchema } from '../config/env.js';
import { BasePgRepository } from './base-pg.repository.js';
import { isUniqueViolation } from './pg-errors.js';
import { poolConfigFor } from './pool-config.js';

/**
 * BasePgRepository against a real PostgreSQL (`DATABASE_URL`, see
 * `vitest.config.integration.ts`). Its own schema, created and dropped here,
 * so it shares nothing with the application's tables.
 */
const SCHEMA = 'it_base_repository';
const itSchema = pgSchema(SCHEMA);
const items = itSchema.table('items', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull().unique(),
  rank: integer('rank').notNull(),
});

@Injectable()
class ItemsRepository extends BasePgRepository<typeof items> {
  protected readonly table = items;
  protected readonly idColumn = items.id;
}

describe('BasePgRepository (integration)', () => {
  let pool: Pool;
  let repo: ItemsRepository;

  beforeAll(async () => {
    pool = new Pool(poolConfigFor(envSchema.parse(process.env)));
    await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await pool.query(`CREATE SCHEMA ${SCHEMA}`);
    await pool.query(`CREATE TABLE ${SCHEMA}.items (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL UNIQUE,
      rank integer NOT NULL
    )`);
    repo = new ItemsRepository(drizzle({ client: pool }));
  });

  beforeEach(async () => {
    await pool.query(`TRUNCATE ${SCHEMA}.items`);
  });

  afterAll(async () => {
    await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await pool.end();
  });

  const seed = (rows: { name: string; rank: number }[]) =>
    repo.insertMany(rows);

  it('inserts, finds, updates and deletes by id', async () => {
    const created = await repo.insert({ name: 'a', rank: 1 });
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await repo.findById(created.id)).toEqual(created);

    expect(await repo.updateById(created.id, { rank: 5 })).toMatchObject({
      rank: 5,
    });
    expect(await repo.deleteById(created.id)).toMatchObject({ id: created.id });
    expect(await repo.findById(created.id)).toBeUndefined();
    expect(await repo.updateById(created.id, { rank: 6 })).toBeUndefined();
  });

  it('inserts nothing for an empty list', async () => {
    expect(await repo.insertMany([])).toEqual([]);
  });

  it('counts and checks existence by predicate', async () => {
    await seed([
      { name: 'a', rank: 1 },
      { name: 'b', rank: 2 },
    ]);
    expect(await repo.count()).toBe(2);
    expect(await repo.count(sql`${items.rank} > 1`)).toBe(1);
    expect(await repo.exists(sql`${items.name} = 'b'`)).toBe(true);
    expect(await repo.exists(sql`${items.name} = 'z'`)).toBe(false);
  });

  it('surfaces a duplicate as a unique violation', async () => {
    await repo.insert({ name: 'a', rank: 1 });
    await expect(repo.insert({ name: 'a', rank: 2 })).rejects.toSatisfy(
      isUniqueViolation,
    );
  });

  describe('findPage', () => {
    it('pages with a total, never repeating or skipping rows that tie', async () => {
      // Every row ties on rank: only the id tiebreak makes OFFSET paging
      // stable. Inserted in DESCENDING id order, so the heap order Postgres
      // would otherwise return differs from the id order asserted below.
      const ids = Array.from({ length: 7 }, () => randomUUID()).sort();
      await repo.insertMany(
        [...ids].reverse().map((id, i) => ({ id, name: `n${i}`, rank: 1 })),
      );
      const spec = {
        sort: { default: { column: items.rank, direction: 'asc' as const } },
      };

      const pages = await Promise.all(
        [1, 2, 3].map((page) => repo.findPage(spec, { page, limit: 3 })),
      );
      expect(pages.flatMap((p) => p.data.map((row) => row.id))).toEqual(ids);
      expect(pages[0]).toMatchObject({
        total: 7,
        totalPages: 3,
        hasNext: true,
        hasPrev: false,
      });
      expect(pages[2]).toMatchObject({ hasNext: false, hasPrev: true });
      expect(pages[2]?.data).toHaveLength(1);
    });

    it('searches case-insensitively, with % and _ taken literally', async () => {
      await seed([
        { name: 'Report_2026', rank: 1 },
        { name: 'ReportX2026', rank: 2 },
        { name: '100% done', rank: 3 },
        { name: '100 done', rank: 4 },
      ]);
      const search = (term: string) =>
        repo.findPage(
          { search: { term, columns: [items.name] } },
          { page: 1, limit: 10 },
        );

      expect((await search('report_')).data.map((r) => r.name)).toEqual([
        'Report_2026',
      ]);
      expect((await search('100%')).data.map((r) => r.name)).toEqual([
        '100% done',
      ]);
      expect((await search('   ')).total).toBe(4);
    });

    it('honours a caller-chosen sort only from the allowed set', async () => {
      await seed([
        { name: 'b', rank: 1 },
        { name: 'a', rank: 2 },
      ]);
      const sort = (by: string) =>
        repo.findPage(
          {
            sort: {
              default: { column: items.rank, direction: 'asc' },
              by,
              order: 'asc',
              allowed: { name: items.name },
            },
          },
          { page: 1, limit: 10 },
        );
      expect((await sort('name')).data.map((r) => r.name)).toEqual(['a', 'b']);
      // Not allowed (and not an own key): the default applies.
      expect((await sort('constructor')).data.map((r) => r.name)).toEqual([
        'b',
        'a',
      ]);
      expect((await sort('rank')).data.map((r) => r.name)).toEqual(['b', 'a']);
    });

    it('ANDs the search with the where clause', async () => {
      await seed([
        { name: 'alpha', rank: 1 },
        { name: 'alpine', rank: 9 },
      ]);
      const page = await repo.findPage(
        {
          where: sql`${items.rank} > 5`,
          search: { term: 'alp', columns: [items.name] },
        },
        { page: 1, limit: 10 },
      );
      expect(page.data.map((r) => r.name)).toEqual(['alpine']);
      expect(page.total).toBe(1);
    });
  });

  describe('transaction', () => {
    it('commits together, and runs after-commit tasks only after the commit', async () => {
      const seen: number[] = [];
      await repo.transaction(async (tx, afterCommit) => {
        await repo.insert({ name: 'a', rank: 1 }, tx);
        afterCommit(async () => {
          seen.push(await repo.count());
        });
        await repo.insert({ name: 'b', rank: 2 }, tx);
      });
      expect(seen).toEqual([2]);
    });

    it('rolls back together, and drops the after-commit tasks', async () => {
      const task = vi.fn<() => void>();
      await expect(
        repo.transaction(async (tx, afterCommit) => {
          await repo.insert({ name: 'a', rank: 1 }, tx);
          afterCommit(task);
          await repo.insert({ name: 'a', rank: 2 }, tx);
        }),
      ).rejects.toSatisfy(isUniqueViolation);
      expect(await repo.count()).toBe(0);
      expect(task).not.toHaveBeenCalled();
    });
  });
});
