import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import type { Database, DrizzleTx, Executor } from '../database/database.js';
import { people } from '../people/people.table.js';
import type { Tree } from './generations.js';
import { type ChildRelation, unionChildren, unions } from './unions.table.js';

export type UnionRow = typeof unions.$inferSelect;

export interface UnionChild {
  personId: string;
  relation: ChildRelation;
  birthOrder: number | null;
}

export interface Union extends UnionRow {
  children: UnionChild[];
}

export const MAX_GRAPH_DEPTH = 10;

/** The unions and child links of the tree, and the queries over its shape. */
@Injectable()
export class TreeRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  private executor(tx?: DrizzleTx): Executor {
    return tx ?? this.db;
  }

  /** The whole shape of the tree, deleted people included: they keep their links. */
  async load(tx: DrizzleTx): Promise<Tree> {
    const [persons, allUnions, children] = await Promise.all([
      tx
        .select({
          id: people.id,
          lineage: people.lineage,
          gender: people.gender,
          generation: people.generation,
        })
        .from(people),
      tx
        .select({
          id: unions.id,
          partnerAId: unions.partnerAId,
          partnerBId: unions.partnerBId,
        })
        .from(unions),
      tx
        .select({
          unionId: unionChildren.unionId,
          childId: unionChildren.childId,
          relation: unionChildren.relation,
        })
        .from(unionChildren),
    ]);
    return { people: persons, unions: allUnions, children };
  }

  /**
   * Whether making `childIds` children of `parentIds` would close a loop:
   * true when a child is one of the parents or one of their ancestors, by
   * any relation.
   */
  async wouldCycle(
    tx: DrizzleTx,
    parentIds: string[],
    childIds: string[],
  ): Promise<boolean> {
    if (parentIds.length === 0 || childIds.length === 0) return false;
    const { rows } = await tx.execute<{ cycle: boolean }>(sql`
      with recursive ancestors(id) as (
        select unnest(${sql.param(parentIds)}::uuid[])
        union
        select parent.id
          from ancestors
          join ${unionChildren} on ${unionChildren.childId} = ancestors.id
          join ${unions} on ${unions.id} = ${unionChildren.unionId}
          cross join lateral (
            values (${unions.partnerAId}), (${unions.partnerBId})
          ) as parent(id)
         where parent.id is not null
      )
      select exists (
        select 1 from ancestors where id = any(${sql.param(childIds)}::uuid[])
      ) as cycle`);
    return rows[0]?.cycle === true;
  }

  async findUnion(id: string, tx?: DrizzleTx): Promise<Union | undefined> {
    const [row] = await this.executor(tx)
      .select()
      .from(unions)
      .where(eq(unions.id, id));
    if (!row) return undefined;
    const [union] = await this.withChildren([row], tx);
    return union;
  }

  /** The unions among `ids`, with their children. */
  async findUnions(ids: string[], tx?: DrizzleTx): Promise<Union[]> {
    if (ids.length === 0) return [];
    const rows = await this.executor(tx)
      .select()
      .from(unions)
      .where(inArray(unions.id, ids));
    return this.withChildren(rows, tx);
  }

  /** The union, its row locked until `tx` ends. */
  async lockUnion(id: string, tx: DrizzleTx): Promise<Union | undefined> {
    const [row] = await tx
      .select()
      .from(unions)
      .where(eq(unions.id, id))
      .for('update');
    if (!row) return undefined;
    const [union] = await this.withChildren([row], tx);
    return union;
  }

  async unionsOf(personId: string, tx?: DrizzleTx): Promise<UnionRow[]> {
    return this.executor(tx)
      .select()
      .from(unions)
      .where(
        or(eq(unions.partnerAId, personId), eq(unions.partnerBId, personId)),
      )
      .orderBy(asc(unions.order), asc(unions.id));
  }

  async insertUnion(
    values: typeof unions.$inferInsert,
    tx: DrizzleTx,
  ): Promise<UnionRow> {
    const [row] = await tx.insert(unions).values(values).returning();
    return row!;
  }

  async updateUnion(
    id: string,
    values: Partial<typeof unions.$inferInsert>,
    tx: DrizzleTx,
  ): Promise<void> {
    await tx.update(unions).set(values).where(eq(unions.id, id));
  }

  async deleteUnion(id: string, tx: DrizzleTx): Promise<void> {
    await tx.delete(unions).where(eq(unions.id, id));
  }

  async putChild(
    unionId: string,
    child: UnionChild,
    tx: DrizzleTx,
  ): Promise<void> {
    const values = {
      unionId,
      childId: child.personId,
      relation: child.relation,
      birthOrder: child.birthOrder,
    };
    await tx
      .insert(unionChildren)
      .values(values)
      .onConflictDoUpdate({
        target: [unionChildren.unionId, unionChildren.childId],
        set: { relation: values.relation, birthOrder: values.birthOrder },
      });
  }

  async removeChild(
    unionId: string,
    personId: string,
    tx: DrizzleTx,
  ): Promise<boolean> {
    const removed = await tx
      .delete(unionChildren)
      .where(
        and(
          eq(unionChildren.unionId, unionId),
          eq(unionChildren.childId, personId),
        ),
      )
      .returning({ childId: unionChildren.childId });
    return removed.length > 0;
  }

  /**
   * The living tree around a person, `depth` generations away (at most
   * `MAX_GRAPH_DEPTH`): its descendants with their partners, or its
   * ancestors. A deleted person is neither shown nor passed through.
   */
  async graph(
    personId: string,
    direction: 'ancestors' | 'descendants',
    depth: number,
  ): Promise<{ personIds: string[]; unions: Union[] }> {
    const step =
      direction === 'descendants'
        ? sql`select ${unionChildren.childId}, reached.depth + 1
                from reached
                join ${unions} on reached.id in (${unions.partnerAId}, ${unions.partnerBId})
                join ${unionChildren} on ${unionChildren.unionId} = ${unions.id}
                join ${people} on ${people.id} = ${unionChildren.childId}
               where reached.depth < ${depth} and ${people.deletedAt} is null`
        : sql`select parent.id, reached.depth + 1
                from reached
                join ${unionChildren} on ${unionChildren.childId} = reached.id
                join ${unions} on ${unions.id} = ${unionChildren.unionId}
                cross join lateral (
                  values (${unions.partnerAId}), (${unions.partnerBId})
                ) as parent(id)
                join ${people} on ${people.id} = parent.id
               where reached.depth < ${depth} and ${people.deletedAt} is null`;
    const { rows } = await this.db.execute<{ id: string }>(sql`
      with recursive reached(id, depth) as (
        select ${personId}::uuid, 0
        union
        ${step}
      )
      select distinct id from reached`);
    const reached = rows.map((row) => row.id);
    // Descendants: every union of someone reached, which brings their
    // partners. Ancestors: the unions someone reached was a child of.
    const related =
      direction === 'descendants'
        ? await this.db
            .select()
            .from(unions)
            .where(
              or(
                inArray(unions.partnerAId, reached),
                inArray(unions.partnerBId, reached),
              ),
            )
        : await this.db
            .selectDistinct({
              id: unions.id,
              partnerAId: unions.partnerAId,
              partnerBId: unions.partnerBId,
              order: unions.order,
              createdAt: unions.createdAt,
              updatedAt: unions.updatedAt,
            })
            .from(unions)
            .innerJoin(unionChildren, eq(unionChildren.unionId, unions.id))
            .where(inArray(unionChildren.childId, reached));
    const withChildren = await this.withChildren(related);
    const inGraph = new Set(reached);
    for (const union of withChildren) {
      if (direction === 'descendants') {
        for (const partner of [union.partnerAId, union.partnerBId]) {
          if (partner) inGraph.add(partner);
        }
      }
      union.children = union.children.filter((child) =>
        inGraph.has(child.personId),
      );
    }
    return { personIds: [...inGraph], unions: withChildren };
  }

  private async withChildren(
    rows: UnionRow[],
    tx?: DrizzleTx,
  ): Promise<Union[]> {
    if (rows.length === 0) return [];
    const children = await this.executor(tx)
      .select({
        unionId: unionChildren.unionId,
        personId: unionChildren.childId,
        relation: unionChildren.relation,
        birthOrder: unionChildren.birthOrder,
      })
      .from(unionChildren)
      .where(
        inArray(
          unionChildren.unionId,
          rows.map((row) => row.id),
        ),
      )
      .orderBy(
        sql`${unionChildren.birthOrder} asc nulls last`,
        asc(unionChildren.childId),
      );
    const byUnion = new Map<string, UnionChild[]>();
    for (const { unionId, ...child } of children) {
      const siblings = byUnion.get(unionId);
      if (siblings) siblings.push(child);
      else byUnion.set(unionId, [child]);
    }
    return rows.map((row) => ({
      ...row,
      children: byUnion.get(row.id) ?? [],
    }));
  }
}
