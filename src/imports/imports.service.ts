import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { BranchesRepository } from '../branches/branches.repository.js';
import { branches } from '../branches/branches.table.js';
import type { Pagination } from '../database/base-pg.repository.js';
import type { DrizzleTx } from '../database/database.js';
import { advisoryXactLock, TREE_STRUCTURE_LOCK } from '../database/pg-locks.js';
import { toEventSnapshot } from '../events/event-response.js';
import type { ExportRow } from '../exports/export-rows.js';
import { ExportsService } from '../exports/exports.service.js';
import { PeopleRepository } from '../people/people.repository.js';
import { people } from '../people/people.table.js';
import { personCodeOf } from '../people/person-code.js';
import { fullNameOf, type PersonRow } from '../people/person.js';
import { toPersonSnapshot } from '../people/person-response.js';
import {
  type ChangeContext,
  type RevisionEntry,
  Revisions,
} from '../revisions/revisions.js';
import { TreeGenerations } from '../tree/tree-generations.js';
import { TreeRepository, type Union } from '../tree/tree.repository.js';
import { toUnionSnapshot } from '../tree/tree.service.js';
import {
  type ChildLink,
  type CurrentTree,
  type ImportPlan,
  planImport,
  type UnionShape,
} from './import-plan.js';
import { type ImportRow, ImportsRepository } from './imports.repository.js';
import type { ImportedItems } from './imports.table.js';
import {
  describeEvents,
  readSheetRows,
  type SheetReading,
} from './sheet-rows.js';
import { readPeopleSheet, WorkbookError } from './workbook.js';

/** The `errorCode`s an import is refused with. */
export const IMPORT_UNREADABLE = 'IMPORT_UNREADABLE';
export const IMPORT_INVALID = 'IMPORT_INVALID';
export const IMPORT_DUPLICATES = 'IMPORT_DUPLICATES';
export const IMPORT_CHANGED = 'IMPORT_CHANGED';

export interface UploadedWorkbook {
  name: string;
  content: Uint8Array;
}

/** What an import says of the file, before or after writing it. */
export type ImportReport = ReturnType<typeof toReport>;

export interface ImportSummary {
  id: string;
  fileName: string;
  actor: { id: string; displayName: string } | null;
  createdAt: Date;
  people: number;
  undoneAt: Date | null;
  undoneBy: { id: string; displayName: string } | null;
}

const toReport = (plan: ImportPlan) => ({
  counts: {
    people: plan.people.length,
    unions: plan.unions.length,
    events: plan.events.length,
  },
  errors: plan.errors,
  warnings: plan.warnings,
  duplicates: plan.duplicates,
  people: plan.people.map(({ sheet, gender, lineage, generation }) => ({
    row: sheet.row,
    code: sheet.code,
    fullName: fullNameOf(sheet),
    gender,
    lineage,
    generation,
    isLiving: sheet.isLiving,
    /** Each date in words, as it was understood. */
    dates: describeEvents(sheet),
  })),
});

const linkKey = (link: ChildLink) =>
  [link.unionId, link.childId, link.relation, link.birthOrder].join(' ');

const partnersOf = (union: UnionShape) =>
  [union.partnerAId, union.partnerBId].filter((id) => id !== null);

const unionKey = (union: UnionShape) =>
  [union.partnerAId, union.partnerBId, union.order].join(' ');

/** How many people a refusal names. */
const NAMED = 10;

/**
 * Adds a spreadsheet of people to the tree (ADR-0010): all of it or none,
 * never a change to someone already there. An import is undone whole, and
 * only while nothing it made has been touched since.
 */
@Injectable()
export class ImportsService {
  constructor(
    private readonly imports: ImportsRepository,
    private readonly people: PeopleRepository,
    private readonly tree: TreeRepository,
    private readonly generations: TreeGenerations,
    private readonly branches: BranchesRepository,
    private readonly revisions: Revisions,
    private readonly exports: ExportsService,
  ) {}

  /** What importing the file would do. Writes nothing. */
  async check(file: UploadedWorkbook): Promise<ImportReport> {
    const reading = await this.read(file);
    return toReport(
      this.plan(
        reading,
        await this.imports.currentTree(),
        randomUUID,
        await this.exportedFor(reading),
      ),
    );
  }

  /**
   * Writes the file's people. 400 with every error when it has any; 409 with
   * the likely duplicates unless `confirmDuplicates`.
   */
  async import(
    file: UploadedWorkbook,
    { confirmDuplicates }: { confirmDuplicates: boolean },
    context: ChangeContext,
  ) {
    const reading = await this.read(file);
    return this.imports.transaction(async (tx) => {
      await advisoryXactLock(tx, TREE_STRUCTURE_LOCK);
      // One for each person, and at most two unions: a couple, and parents.
      const ids = await this.imports.newIds(reading.people.length * 3, tx);
      const tree = await this.imports.currentTree(tx);
      const plan = this.plan(
        reading,
        tree,
        () => ids.shift()!,
        await this.exportedFor(reading, tx),
      );
      const report = toReport(plan);
      if (plan.errors.length > 0) {
        throw new BadRequestException({
          statusCode: 400,
          message: 'The file has errors: nothing was imported',
          errorCode: IMPORT_INVALID,
          errors: report.errors,
          warnings: report.warnings,
          duplicates: report.duplicates,
        });
      }
      if (plan.duplicates.length > 0 && !confirmDuplicates) {
        throw new ConflictException({
          statusCode: 409,
          message:
            'Some people may be recorded already: nothing was imported. Send the file again with confirmDuplicates=true if they are not',
          errorCode: IMPORT_DUPLICATES,
          duplicates: report.duplicates,
        });
      }
      const { created, codes } = await this.write(tx, plan, context);
      const row = await this.imports.insert(
        {
          fileName: file.name.slice(0, 255),
          actorId: context.actorId,
          created,
        },
        tx,
      );
      return {
        id: row.id,
        ...report,
        people: report.people.map((person, index) => ({
          ...person,
          id: plan.people[index]!.id,
          personCode: codes.get(plan.people[index]!.id)!,
        })),
      };
    });
  }

  /**
   * Takes the import back out of the tree: its people deleted (an admin may
   * restore one, linked to nobody), its unions and events gone, all of it in
   * the history. 409 once anything it made was changed, added to or linked.
   */
  async undo(id: string, context: ChangeContext): Promise<ImportSummary> {
    const undone = await this.imports.transaction(async (tx) => {
      await advisoryXactLock(tx, TREE_STRUCTURE_LOCK);
      const row = await this.imports.lock(id, tx);
      if (!row) throw new NotFoundException('Import not found');
      if (row.undoneAt) {
        throw new ConflictException('This import is already undone');
      }
      const { created } = row;
      const persons = await this.imports.lockPeople(created.personIds, tx);
      await this.assertUntouched(tx, created, persons);
      await this.takeBack(tx, created, persons, context);
      await this.generations.recompute(tx, context);
      return (await this.imports.updateById(
        id,
        { undoneAt: new Date(), undoneBy: context.actorId },
        tx,
      ))!;
    });
    const [summary] = await this.summarize([undone]);
    return summary!;
  }

  /** The imports, newest first. */
  async list(pagination: Pagination) {
    const page = await this.imports.findPage({}, pagination);
    return { ...page, data: await this.summarize(page.data) };
  }

  private async read(file: UploadedWorkbook): Promise<SheetReading> {
    try {
      return readSheetRows(await readPeopleSheet(file.content), new Date());
    } catch (error) {
      if (!(error instanceof WorkbookError)) throw error;
      throw new BadRequestException({
        statusCode: 400,
        message: error.message,
        errorCode: IMPORT_UNREADABLE,
      });
    }
  }

  /** What to tell an edited row by; nothing when no row needs it. */
  private exportedFor(
    reading: SheetReading,
    tx?: DrizzleTx,
  ): Promise<Map<number, ExportRow>> {
    return reading.recorded.length > 0
      ? this.exports.rowsByNumber(tx)
      : Promise.resolve(new Map());
  }

  private plan(
    reading: SheetReading,
    tree: CurrentTree,
    newId: () => string,
    exported: Map<number, ExportRow>,
  ): ImportPlan {
    const plan = planImport({
      rows: reading.people,
      recorded: reading.recorded,
      isMisread: reading.errors.length > 0,
      exported,
      tree,
      newId,
      now: new Date(),
    });
    const merged = (a: SheetReading['errors'], b: SheetReading['errors']) =>
      [...a, ...b].sort((x, y) => x.row - y.row);
    return {
      ...plan,
      errors: merged(reading.errors, plan.errors),
      warnings: merged(reading.warnings, plan.warnings),
    };
  }

  private async write(
    tx: DrizzleTx,
    plan: ImportPlan,
    context: ChangeContext,
  ): Promise<{ created: ImportedItems; codes: Map<string, string> }> {
    // Deleting someone takes no tree lock, only their row.
    const linked = await this.imports.lockPeople(plan.linkedTo, tx);
    if (linked.length !== plan.linkedTo.length) {
      throw new ConflictException(
        'Someone the file links to was just deleted: check the file again',
      );
    }
    const own = new Set(plan.unions.map((union) => union.id));
    const extended = [
      ...new Set(plan.children.map((child) => child.unionId)),
    ].filter((id) => !own.has(id));
    const before = await this.tree.findUnions(extended, tx);

    const added = await this.imports.insertPeople(plan.people, tx);
    await this.imports.insertUnions(plan.unions, tx);
    await this.imports.insertChildren(plan.children, tx);
    const events = await this.imports.insertEvents(plan.events, tx);

    await this.revisions.recordAll(
      tx,
      [
        ...added.map((person): RevisionEntry => ({
          entity: 'person',
          entityId: person.id,
          action: 'create',
          before: null,
          after: toPersonSnapshot(person),
        })),
        ...(await this.tree.findUnions([...own], tx)).map(
          (union): RevisionEntry => ({
            entity: 'union',
            entityId: union.id,
            action: 'create',
            before: null,
            after: toUnionSnapshot(union),
          }),
        ),
        ...(await this.unionUpdates(tx, before)),
        ...events.map((event): RevisionEntry => ({
          entity: 'event',
          entityId: event.id,
          action: 'create',
          before: null,
          after: toEventSnapshot(event),
        })),
      ],
      context,
    );
    // The new people's are already right; one already here may gain one.
    await this.generations.recompute(tx, context);
    return {
      created: {
        personIds: added.map((person) => person.id),
        unions: plan.unions,
        eventIds: events.map((event) => event.id),
        children: plan.children,
      },
      codes: new Map(
        added.map((person) => [person.id, personCodeOf(person.number)]),
      ),
    };
  }

  /** The revisions of unions that were `before` and are now otherwise. */
  private async unionUpdates(
    tx: DrizzleTx,
    before: Union[],
  ): Promise<RevisionEntry[]> {
    const after = new Map(
      (
        await this.tree.findUnions(
          before.map((union) => union.id),
          tx,
        )
      ).map((union) => [union.id, union]),
    );
    return before.map((union) => ({
      entity: 'union',
      entityId: union.id,
      action: 'update',
      before: toUnionSnapshot(union),
      after: toUnionSnapshot(after.get(union.id)!),
    }));
  }

  /** 409 unless all the import made is as it made it, with nothing added. */
  private async assertUntouched(
    tx: DrizzleTx,
    created: ImportedItems,
    persons: PersonRow[],
  ): Promise<void> {
    const { personIds, eventIds } = created;
    const unionIds = created.unions.map((union) => union.id);
    const touched = await this.imports.changedSince('person', personIds, tx);
    const live = new Set(persons.map((person) => person.id));
    for (const id of personIds) if (!live.has(id)) touched.add(id);

    // By what they are, not by their history: a later import that added to
    // them and was undone has left them as they were.
    const madeUnions = new Map(
      created.unions.map((union) => [union.id, unionKey(union)]),
    );
    for (const union of await this.imports.lockUnionsOf(
      personIds,
      unionIds,
      tx,
    )) {
      if (madeUnions.get(union.id) === unionKey(union)) {
        madeUnions.delete(union.id);
      } else {
        for (const id of partnersOf(union)) touched.add(id);
      }
    }
    for (const union of created.unions) {
      if (!madeUnions.has(union.id)) continue;
      for (const id of partnersOf(union)) touched.add(id);
    }

    const made = new Set(created.children.map(linkKey));
    const links = await this.imports.linksOf(personIds, unionIds, tx);
    for (const link of links) {
      if (!made.delete(linkKey(link))) touched.add(link.childId);
    }
    for (const link of created.children) {
      if (made.has(linkKey(link))) touched.add(link.childId);
    }

    const ownEvents = new Set(eventIds);
    const changedEvents = await this.imports.changedSince(
      'event',
      eventIds,
      tx,
    );
    const events = await this.imports.eventsOf(personIds, unionIds, tx);
    let otherwise = changedEvents.size;
    for (const event of events) {
      if (ownEvents.has(event.id)) continue;
      otherwise++;
      if (event.personId) touched.add(event.personId);
    }
    const founders = await this.branches.find(
      inArray(branches.founderId, personIds),
      { tx },
    );
    for (const branch of founders) touched.add(branch.founderId);

    if (touched.size === 0 && otherwise === 0) return;
    const named = await this.people.find(
      inArray(people.id, [...touched].slice(0, NAMED)),
      { tx },
    );
    throw new ConflictException({
      statusCode: 409,
      message:
        'What this import made has been changed or added to since: it can no longer be undone',
      errorCode: IMPORT_CHANGED,
      people: named.map((person) => personCodeOf(person.number)),
    });
  }

  private async takeBack(
    tx: DrizzleTx,
    created: ImportedItems,
    rows: PersonRow[],
    context: ChangeContext,
  ): Promise<void> {
    const { personIds, eventIds } = created;
    const unionIds = created.unions.map((union) => union.id);
    const names = await this.people.namesOf(personIds, tx);
    const events = await this.imports.eventsOf(personIds, [], tx);
    const own = await this.tree.findUnions(unionIds, tx);
    const ownIds = new Set(unionIds);
    const extended = await this.tree.findUnions(
      [...new Set(created.children.map((child) => child.unionId))].filter(
        (id) => !ownIds.has(id),
      ),
      tx,
    );

    await this.imports.removeItems({ personIds, unionIds, eventIds }, tx);

    await this.revisions.recordAll(
      tx,
      [
        ...events.map((event): RevisionEntry => ({
          entity: 'event',
          entityId: event.id,
          action: 'delete',
          before: toEventSnapshot(event),
          after: null,
        })),
        ...own.map((union): RevisionEntry => ({
          entity: 'union',
          entityId: union.id,
          action: 'delete',
          before: toUnionSnapshot(union),
          after: null,
        })),
        ...(await this.unionUpdates(tx, extended)),
        ...rows.map((row): RevisionEntry => ({
          entity: 'person',
          entityId: row.id,
          action: 'delete',
          before: toPersonSnapshot({ ...row, names: names.get(row.id) ?? [] }),
          after: null,
        })),
      ],
      context,
    );
  }

  private async summarize(rows: ImportRow[]): Promise<ImportSummary[]> {
    const names = await this.imports.accountNames(
      rows.flatMap((row) => [
        row.actorId,
        ...(row.undoneBy ? [row.undoneBy] : []),
      ]),
    );
    const accountOf = (id: string | null) => {
      const displayName = id === null ? undefined : names.get(id);
      return id !== null && displayName !== undefined
        ? { id, displayName }
        : null;
    };
    return rows.map((row) => ({
      id: row.id,
      fileName: row.fileName,
      actor: accountOf(row.actorId),
      createdAt: row.createdAt,
      people: row.created.personIds.length,
      undoneAt: row.undoneAt,
      undoneBy: accountOf(row.undoneBy),
    }));
  }
}
