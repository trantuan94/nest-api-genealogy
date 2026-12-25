import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import type {
  PaginatedResult,
  Pagination,
} from '../database/base-pg.repository.js';
import type { DrizzleTx } from '../database/database.js';
import { isUniqueViolation } from '../database/pg-errors.js';
import { PeopleRepository } from '../people/people.repository.js';
import { PeopleService } from '../people/people.service.js';
import { fullNameOf, type Person } from '../people/person.js';
import { personCodeOf } from '../people/person-code.js';
import {
  type ChangeContext,
  type Revision,
  Revisions,
} from '../revisions/revisions.js';
import { TreeRepository } from '../tree/tree.repository.js';
import { computeMembership, type Membership } from './branch-membership.js';
import { BranchesRepository } from './branches.repository.js';
import type { CreateBranch, UpdateBranch } from './branches.schemas.js';
import type { BranchRow } from './branches.table.js';

const NOT_FOUND = 'Branch not found';

export const toBranchSnapshot = (branch: BranchRow) => ({
  id: branch.id,
  founderId: branch.founderId,
  name: branch.name,
  order: branch.order,
  notes: branch.notes,
});

export interface BranchView {
  branch: BranchRow;
  founder: Person | undefined;
  parentId: string | null;
  /** The people in the tree who belong to it, its sub-branches' included. */
  memberCount: number;
}

/** Order among siblings: by `order` (unset last), then name. */
const bySiblingOrder = (a: BranchRow, b: BranchRow) =>
  (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) ||
  a.name.localeCompare(b.name, 'vi') ||
  a.id.localeCompare(b.id);

/**
 * The branches of the clan. A branch stores its founder, name and order;
 * who belongs to it and where it nests are computed from the tree on every
 * read (ADR-0005), so a change to the tree shows at once. A branch is
 * founded under its founder's row lock — the lock a person's delete or
 * lineage change takes, which a founder refuses (409).
 */
@Injectable()
export class BranchesService {
  constructor(
    private readonly branches: BranchesRepository,
    private readonly people: PeopleRepository,
    private readonly peopleService: PeopleService,
    private readonly tree: TreeRepository,
    private readonly revisions: Revisions,
  ) {}

  /** Every branch, with its founder, parent and member count. */
  async list(): Promise<BranchView[]> {
    const { rows, membership, deleted } = await this.read();
    const founders = new Map(
      (await this.peopleService.findLive(rows.map((row) => row.founderId))).map(
        (person) => [person.id, person],
      ),
    );
    return [...rows].sort(bySiblingOrder).map((branch) => ({
      branch,
      founder: founders.get(branch.founderId),
      parentId: membership.parentOf.get(branch.id) ?? null,
      memberCount: [...membership.membersOf.get(branch.id)!].filter(
        (id) => !deleted.has(id),
      ).length,
    }));
  }

  async get(id: string): Promise<BranchView> {
    const view = (await this.list()).find((each) => each.branch.id === id);
    if (!view) throw new NotFoundException(NOT_FOUND);
    return view;
  }

  /** The people of a branch, its sub-branches' included; 404 for none. */
  async membersOf(id: string): Promise<string[]> {
    const { rows, membership } = await this.read();
    if (!rows.some((row) => row.id === id)) {
      throw new NotFoundException(NOT_FOUND);
    }
    return [...membership.membersOf.get(id)!];
  }

  /** The innermost branch the person belongs to, or null. */
  async branchOf(personId: string): Promise<string | null> {
    const { membership } = await this.read();
    return membership.branchOf.get(personId) ?? null;
  }

  /**
   * Founds a branch. 400 unless the founder is a lineage member in the
   * tree; 409 for a person who already founded one.
   */
  create(input: CreateBranch, context: ChangeContext): Promise<BranchRow> {
    return this.branches.transaction(async (tx) => {
      const founder = await this.people.lock(input.founderId, 'live', tx);
      if (!founder) {
        throw new BadRequestException('The founder is not in the tree');
      }
      if (founder.lineage !== 'member') {
        throw new BadRequestException(
          'A branch is founded by a lineage member',
        );
      }
      if (await this.branches.foundedBy(founder.id, tx)) {
        throw new ConflictException('This person already founded a branch');
      }
      let created: BranchRow;
      try {
        created = await this.branches.insert(
          {
            founderId: founder.id,
            name: input.name,
            order: input.order ?? null,
            notes: input.notes ?? null,
          },
          tx,
        );
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ConflictException('This person already founded a branch');
        }
        throw error;
      }
      await this.record(tx, 'create', null, created, context);
      return created;
    });
  }

  update(
    id: string,
    patch: UpdateBranch,
    context: ChangeContext,
  ): Promise<BranchRow> {
    return this.branches.transaction(async (tx) => {
      const locked = await this.branches.lock(id, tx);
      if (!locked) throw new NotFoundException(NOT_FOUND);
      const updated = (await this.branches.updateById(
        id,
        {
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.order !== undefined ? { order: patch.order } : {}),
          ...(patch.notes !== undefined ? { notes: patch.notes ?? null } : {}),
        },
        tx,
      ))!;
      if (
        !isDeepStrictEqual(toBranchSnapshot(locked), toBranchSnapshot(updated))
      ) {
        await this.record(tx, 'update', locked, updated, context);
      }
      return updated;
    });
  }

  /** Deletes the branch; its people stay, in the branch it nested in. */
  async remove(id: string, context: ChangeContext): Promise<void> {
    await this.branches.transaction(async (tx) => {
      const locked = await this.branches.lock(id, tx);
      if (!locked) throw new NotFoundException(NOT_FOUND);
      await this.branches.deleteById(id, tx);
      await this.record(tx, 'delete', locked, null, context);
    });
  }

  /** The branch's revisions, newest first; kept after it is deleted. */
  history(
    id: string,
    pagination: Pagination,
  ): Promise<PaginatedResult<Revision>> {
    return this.revisions.historyOf('branch', id, pagination);
  }

  /** The branches and the tree, read together, and who belongs where. */
  private read(): Promise<{
    rows: BranchRow[];
    membership: Membership;
    deleted: Set<string>;
  }> {
    return this.branches.transaction(async (tx) => {
      const [rows, tree, deleted] = await Promise.all([
        this.branches.all(tx),
        this.tree.load(tx),
        this.branches.deletedPeople(tx),
      ]);
      return {
        rows,
        membership: computeMembership(
          tree,
          rows.map((row) => ({ id: row.id, founderId: row.founderId })),
        ),
        deleted,
      };
    });
  }

  private record(
    tx: DrizzleTx,
    action: 'create' | 'update' | 'delete',
    before: BranchRow | null,
    after: BranchRow | null,
    context: ChangeContext,
  ): Promise<void> {
    return this.revisions.record(
      tx,
      {
        entity: 'branch',
        entityId: (after ?? before)!.id,
        action,
        before: before && toBranchSnapshot(before),
        after: after && toBranchSnapshot(after),
      },
      context,
    );
  }
}

export const founderSummary = (founder: Person | undefined) =>
  founder
    ? {
        id: founder.id,
        code: personCodeOf(founder.number),
        fullName: fullNameOf(founder),
      }
    : null;
