import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequestId } from '../logging/request-id.decorator.js';
import { type HistoryQuery, historySchema } from '../people/people.schemas.js';
import { PersonPolicy } from '../people/person.policy.js';
import type { User } from '../users/user.js';
import {
  branchIdSchema,
  type CreateBranch,
  createBranchSchema,
  type UpdateBranch,
  updateBranchSchema,
} from './branches.schemas.js';
import {
  type BranchView,
  BranchesService,
  founderSummary,
  toBranchSnapshot,
} from './branches.service.js';
import type { BranchRow } from './branches.table.js';

const toBranchResponse = (view: BranchView) => ({
  ...toBranchSnapshot(view.branch),
  founder: founderSummary(view.founder),
  parentId: view.parentId,
  memberCount: view.memberCount,
  createdAt: view.branch.createdAt.toISOString(),
  updatedAt: view.branch.updatedAt.toISOString(),
});

type BranchNode = ReturnType<typeof toBranchResponse> & {
  branches: BranchNode[];
};

/** The branches as a tree: each with the ones nested in it, in order. */
const toBranchTree = (views: BranchView[]): BranchNode[] => {
  const nodes = new Map(
    views.map((view) => [
      view.branch.id,
      { ...toBranchResponse(view), branches: [] as BranchNode[] },
    ]),
  );
  const roots: BranchNode[] = [];
  for (const view of views) {
    const node = nodes.get(view.branch.id)!;
    const parent = view.parentId ? nodes.get(view.parentId) : undefined;
    (parent ? parent.branches : roots).push(node);
  }
  return roots;
};

const toRowResponse = (branch: BranchRow) => ({
  ...toBranchSnapshot(branch),
  createdAt: branch.createdAt.toISOString(),
  updatedAt: branch.updatedAt.toISOString(),
});

/**
 * The branches (chi) of the clan. Members read, editors write. Who belongs
 * to a branch follows from the tree: its founder's line and their spouses.
 */
@ApiTags('branches')
@ApiBearerAuth()
@Controller('branches')
export class BranchesController {
  constructor(private readonly branches: BranchesService) {}

  /**
   * The branches, as a tree
   *
   * @remarks A branch whose founder descends from another's founder is
   * nested in it. Siblings are ordered by `order`, then by name.
   */
  @Can(PersonPolicy, 'read')
  @Get()
  async list() {
    return toBranchTree(await this.branches.list());
  }

  /** One branch */
  @Can(PersonPolicy, 'read')
  @Get(':id')
  async get(@Param('id', { schema: branchIdSchema }) id: string) {
    return toBranchResponse(await this.branches.get(id));
  }

  /** A branch's history, newest first; kept after it is deleted */
  @Can(PersonPolicy, 'read')
  @Get(':id/history')
  async history(
    @Param('id', { schema: branchIdSchema }) id: string,
    @Query({ schema: historySchema }) query: HistoryQuery,
  ) {
    const page = await this.branches.history(id, query);
    return {
      ...page,
      data: page.data.map((revision) => ({
        ...revision,
        createdAt: revision.createdAt.toISOString(),
      })),
    };
  }

  /**
   * Found a branch
   *
   * @remarks The founder is a lineage member in the tree (400 otherwise),
   * and founds at most one (409). The founder is fixed once founded.
   */
  @Can(PersonPolicy, 'edit')
  @Post()
  async create(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Body({ schema: createBranchSchema }) body: CreateBranch,
  ) {
    return toRowResponse(
      await this.branches.create(body, { actorId: user.id, requestId }),
    );
  }

  /** Rename a branch, or change its order or notes */
  @Can(PersonPolicy, 'edit')
  @Patch(':id')
  async update(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Param('id', { schema: branchIdSchema }) id: string,
    @Body({ schema: updateBranchSchema }) body: UpdateBranch,
  ) {
    return toRowResponse(
      await this.branches.update(id, body, { actorId: user.id, requestId }),
    );
  }

  /**
   * Delete a branch
   *
   * @remarks Its people stay in the tree, in the branch it nested in.
   */
  @Can(PersonPolicy, 'edit')
  @Delete(':id')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Param('id', { schema: branchIdSchema }) id: string,
  ) {
    await this.branches.remove(id, { actorId: user.id, requestId });
  }
}
