import { isDeepStrictEqual } from 'node:util';
import type { RevisionAction, RevisionEntity } from './revisions.table.js';

/** One change to record: `Revisions.record` takes these, `entriesOf` makes them. */
export interface RevisionEntry {
  entity: RevisionEntity;
  entityId: string;
  action: RevisionAction;
  before: object | null;
  after: object | null;
}

/**
 * The entries of one kind of thing, each holding what `snapshot` keeps of it.
 * Declared once a kind, beside its snapshot (`personHistory`), so that a
 * change says only what the thing was and what it is.
 */
export const entriesOf = <T extends { id: string }>(
  entity: RevisionEntity,
  snapshot: (thing: T) => object,
) => ({
  created: (after: T): RevisionEntry => ({
    entity,
    entityId: after.id,
    action: 'create',
    before: null,
    after: snapshot(after),
  }),
  updated: (before: T, after: T): RevisionEntry => ({
    entity,
    entityId: before.id,
    action: 'update',
    before: snapshot(before),
    after: snapshot(after),
  }),
  deleted: (before: T): RevisionEntry => ({
    entity,
    entityId: before.id,
    action: 'delete',
    before: snapshot(before),
    after: null,
  }),
  restored: (before: T, after: T): RevisionEntry => ({
    entity,
    entityId: before.id,
    action: 'restore',
    before: snapshot(before),
    after: snapshot(after),
  }),
});

/**
 * Whether the entry says anything: an update that left all as it was does
 * not. A restore always does, though what is restored looks the same.
 */
export const isChange = ({ action, before, after }: RevisionEntry): boolean =>
  action !== 'update' || !isDeepStrictEqual(before, after);
