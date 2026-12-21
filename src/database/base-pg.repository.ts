import { Logger } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  or,
  type InferInsertModel,
  type InferSelectModel,
  type SQL,
} from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { Database, DrizzleTx, Executor } from './database.js';

export type SortOrder = 'asc' | 'desc';

export interface OrderBy {
  column: PgColumn;
  direction: SortOrder;
}

export interface PaginatedResult<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

/**
 * What a paginated listing asks for. Filters are `eq()`s the listing writes
 * into `where`: there is no map from query keys to columns, so no key can
 * filter on a column nobody meant to expose.
 */
export interface PageSpec {
  where?: SQL;
  /** Case-insensitive substring search over `columns`, LIKE-escaped. */
  search?: { term: string | undefined; columns: PgColumn[] };
  sort?: {
    default: OrderBy;
    /** A caller's choice, honoured only when it names a key of `allowed`. */
    by?: string;
    order?: SortOrder;
    allowed?: Record<string, PgColumn>;
  };
  tx?: DrizzleTx;
}

export interface Pagination {
  page: number;
  limit: number;
}

/** `%`, `_` and `\` are literal in a search term, not wildcards. */
export const escapeLikePattern = (value: string): string =>
  value.replace(/[\\%_]/g, (char) => `\\${char}`);

/** Registered with `transaction`; runs only once the commit has succeeded. */
export type AfterCommit = (task: () => unknown) => void;

/**
 * CRUD over one table of the service's database. A repository names its
 * `table` and its `idColumn` (which must be the primary key, or `deleteById`
 * becomes a multi-row delete) and adds the queries its feature needs:
 *
 * ```ts
 * @Injectable()
 * export class PersonsRepository extends BasePgRepository<typeof persons> {
 *   protected readonly table = persons;
 *   protected readonly idColumn = persons.id;
 * }
 * ```
 *
 * Row types are ASSERTED, not proven: Drizzle cannot infer a result type
 * through a generic table, so each method ends in a cast to `TSelect`. A
 * projecting query (`select({...})`) belongs in the subclass, typed there.
 *
 * Every method takes an optional `tx`, so a caller composes several writes
 * into one transaction without the repository knowing. Inside a transaction,
 * pass `tx`: a query on `this.db` runs on another pooled connection, outside it.
 */
export abstract class BasePgRepository<
  TTable extends PgTable,
  TSelect = InferSelectModel<TTable>,
  TInsert = InferInsertModel<TTable>,
> {
  protected abstract readonly table: TTable;
  protected abstract readonly idColumn: PgColumn;

  protected readonly logger = new Logger(this.constructor.name);

  constructor(@InjectDrizzle() protected readonly db: Database) {}

  protected executor(tx?: DrizzleTx): Executor {
    return tx ?? this.db;
  }

  async findById(id: string, tx?: DrizzleTx): Promise<TSelect | undefined> {
    return this.findOne(eq(this.idColumn, id), tx);
  }

  async findOne(where: SQL, tx?: DrizzleTx): Promise<TSelect | undefined> {
    const [row] = await this.executor(tx)
      .select()
      .from(this.table as PgTable)
      .where(where)
      .limit(1);
    return row as TSelect | undefined;
  }

  async find(
    where?: SQL,
    options: {
      orderBy?: OrderBy[];
      limit?: number;
      offset?: number;
      tx?: DrizzleTx;
    } = {},
  ): Promise<TSelect[]> {
    let query = this.executor(options.tx)
      .select()
      .from(this.table as PgTable)
      .where(where)
      .$dynamic();
    if (options.orderBy?.length) {
      query = query.orderBy(
        ...options.orderBy.map(({ column, direction }) =>
          direction === 'desc' ? desc(column) : asc(column),
        ),
      );
    }
    if (options.limit !== undefined) query = query.limit(options.limit);
    if (options.offset !== undefined) query = query.offset(options.offset);
    return (await query) as TSelect[];
  }

  /**
   * One page of a listing. Rows and total share one predicate and run in
   * parallel; `idColumn` is always the LAST sort key, so OFFSET paging over
   * rows that tie on the chosen column can neither repeat nor skip one.
   */
  async findPage(
    spec: PageSpec,
    { page, limit }: Pagination,
  ): Promise<PaginatedResult<TSelect>> {
    const where = and(spec.where, this.searchFor(spec));
    const [data, total] = await Promise.all([
      this.find(where, {
        orderBy: this.orderFor(spec),
        limit,
        offset: (page - 1) * limit,
        tx: spec.tx,
      }),
      this.count(where, spec.tx),
    ]);
    const totalPages = Math.ceil(total / limit);
    return {
      data,
      total,
      page,
      limit,
      totalPages,
      hasNext: page < totalPages,
      hasPrev: page > 1,
    };
  }

  async count(where?: SQL, tx?: DrizzleTx): Promise<number> {
    const [row] = await this.executor(tx)
      .select({ value: count() })
      .from(this.table as PgTable)
      .where(where);
    return row?.value ?? 0;
  }

  async exists(where: SQL, tx?: DrizzleTx): Promise<boolean> {
    return (await this.findOne(where, tx)) !== undefined;
  }

  async insert(values: TInsert, tx?: DrizzleTx): Promise<TSelect> {
    const [row] = await this.executor(tx)
      .insert(this.table as PgTable)
      .values(values as InferInsertModel<PgTable>)
      .returning();
    return row as TSelect;
  }

  async insertMany(values: TInsert[], tx?: DrizzleTx): Promise<TSelect[]> {
    if (values.length === 0) return [];
    return (await this.executor(tx)
      .insert(this.table as PgTable)
      .values(values as InferInsertModel<PgTable>[])
      .returning()) as TSelect[];
  }

  /** The updated row, or undefined when no row has that id. */
  async updateById(
    id: string,
    changes: Partial<TInsert>,
    tx?: DrizzleTx,
  ): Promise<TSelect | undefined> {
    const [row] = await this.update(eq(this.idColumn, id), changes, tx);
    return row;
  }

  async update(
    where: SQL,
    changes: Partial<TInsert>,
    tx?: DrizzleTx,
  ): Promise<TSelect[]> {
    return (await this.executor(tx)
      .update(this.table as PgTable)
      .set(changes as Record<string, unknown>)
      .where(where)
      .returning()) as TSelect[];
  }

  /** The deleted row, or undefined when no row had that id. */
  async deleteById(id: string, tx?: DrizzleTx): Promise<TSelect | undefined> {
    const [row] = await this.delete(eq(this.idColumn, id), tx);
    return row;
  }

  async delete(where: SQL, tx?: DrizzleTx): Promise<TSelect[]> {
    return (await this.executor(tx)
      .delete(this.table as PgTable)
      .where(where)
      .returning()) as TSelect[];
  }

  /**
   * Runs `work` in one transaction (READ COMMITTED: there is no isolation
   * knob, which would invite SERIALIZABLE without the retry loop it needs).
   * Tasks given to `afterCommit` run in order once the commit succeeds, and
   * are dropped if `work` throws. A failing task is logged, never rethrown:
   * the write has committed, and an error now would invite a retry of
   * something that succeeded.
   *
   * Never await an HTTP call or a queue inside `work`: it holds a pooled
   * connection, and its locks, the whole time. Do that in `afterCommit`.
   */
  async transaction<T>(
    work: (tx: DrizzleTx, afterCommit: AfterCommit) => Promise<T>,
  ): Promise<T> {
    const tasks: (() => unknown)[] = [];
    const result = await this.db.transaction((tx) =>
      work(tx, (task) => tasks.push(task)),
    );
    for (const task of tasks) {
      try {
        await task();
      } catch (error) {
        this.logger.error(
          'After-commit task failed',
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return result;
  }

  private searchFor({ search }: PageSpec): SQL | undefined {
    const term = search?.term?.trim();
    if (!search || !term || search.columns.length === 0) return undefined;
    const pattern = `%${escapeLikePattern(term)}%`;
    return or(...search.columns.map((column) => ilike(column, pattern)));
  }

  private orderFor({ sort }: PageSpec): OrderBy[] {
    if (!sort) return [{ column: this.idColumn, direction: 'asc' }];
    // Own keys only: `?sortBy=constructor` must not reach Object.prototype.
    const chosen =
      sort.by && sort.allowed && Object.hasOwn(sort.allowed, sort.by)
        ? sort.allowed[sort.by]
        : undefined;
    const primary: OrderBy = chosen
      ? { column: chosen, direction: sort.order ?? sort.default.direction }
      : sort.default;
    return primary.column === this.idColumn
      ? [primary]
      : [primary, { column: this.idColumn, direction: primary.direction }];
  }
}
