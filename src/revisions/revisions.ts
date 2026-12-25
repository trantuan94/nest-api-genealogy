import { Injectable, Module } from '@nestjs/common';
import { and, count, desc, eq } from 'drizzle-orm';
import { InjectDrizzle } from '@nestjs/drizzle';
import type {
  PaginatedResult,
  Pagination,
} from '../database/base-pg.repository.js';
import { inBatches } from '../database/batches.js';
import type { Database, DrizzleTx } from '../database/database.js';
import { users } from '../users/users.table.js';
import { isChange, type RevisionEntry } from './revision-entry.js';
import {
  type RevisionAction,
  type RevisionEntity,
  revisions,
} from './revisions.table.js';

/** Who made a change, and in which request: stamped on its revision. */
export interface ChangeContext {
  actorId: string;
  requestId: string | undefined;
}

export interface Revision {
  id: string;
  action: RevisionAction;
  actor: { id: string; displayName: string } | null;
  requestId: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  createdAt: Date;
}

/**
 * The history of the genealogy. `record` takes the writer's transaction and
 * nothing else can: a change and its revision commit together or not at all.
 * What locks and reads a thing before and after is the writer's.
 */
@Injectable()
export class Revisions {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /**
   * Records the changes, one or many; an update that changed nothing is left
   * out. The entries come of the kind's own history (`personHistory`).
   */
  async record(
    tx: DrizzleTx,
    entries: RevisionEntry | RevisionEntry[],
    { actorId, requestId }: ChangeContext,
  ): Promise<void> {
    const changes = [entries].flat().filter(isChange);
    for (const batch of inBatches(changes)) {
      await tx.insert(revisions).values(
        batch.map((entry) => ({
          entityType: entry.entity,
          entityId: entry.entityId,
          action: entry.action,
          actorId,
          requestId: requestId ?? null,
          before: entry.before as Record<string, unknown> | null,
          after: entry.after as Record<string, unknown> | null,
        })),
      );
    }
  }

  /** One entity's revisions, newest first. An actor since deleted is null. */
  async historyOf(
    entity: RevisionEntity,
    entityId: string,
    { page, limit }: Pagination,
  ): Promise<PaginatedResult<Revision>> {
    const where = and(
      eq(revisions.entityType, entity),
      eq(revisions.entityId, entityId),
    );
    const [rows, [total]] = await Promise.all([
      this.db
        .select({
          id: revisions.id,
          action: revisions.action,
          actorId: revisions.actorId,
          actorName: users.displayName,
          requestId: revisions.requestId,
          before: revisions.before,
          after: revisions.after,
          createdAt: revisions.createdAt,
        })
        .from(revisions)
        .leftJoin(users, eq(users.id, revisions.actorId))
        .where(where)
        // uuidv7: id order is write order, and unique.
        .orderBy(desc(revisions.id))
        .limit(limit)
        .offset((page - 1) * limit),
      this.db.select({ value: count() }).from(revisions).where(where),
    ]);
    const totalCount = total?.value ?? 0;
    const totalPages = Math.ceil(totalCount / limit);
    return {
      data: rows.map(({ actorId, actorName, ...row }) => ({
        ...row,
        actor:
          actorId && actorName !== null
            ? { id: actorId, displayName: actorName }
            : null,
      })),
      total: totalCount,
      page,
      limit,
      totalPages,
      hasNext: page < totalPages,
      hasPrev: page > 1,
    };
  }
}

@Module({ providers: [Revisions], exports: [Revisions] })
export class RevisionsModule {}
