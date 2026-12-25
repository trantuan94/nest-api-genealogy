import { BranchesService } from '../branches/branches.service.js';
import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequestId } from '../logging/request-id.decorator.js';
import type { ChangeContext } from '../revisions/revisions.js';
import type { User } from '../users/user.js';
import {
  type CreatePerson,
  createPersonSchema,
  type HistoryQuery,
  historySchema,
  type ListPeople,
  listPeopleSchema,
  personIdSchema,
  type ReplaceNames,
  replaceNamesSchema,
  type UpdatePerson,
  updatePersonSchema,
} from './people.schemas.js';
import { PeopleService } from './people.service.js';
import {
  FULL_VIEW,
  toPersonPage,
  toPersonResponse,
  withoutHidden,
} from './person-response.js';
import { PersonPolicy } from './person.policy.js';

const contextOf = (
  user: User,
  requestId: string | undefined,
): ChangeContext => ({
  actorId: user.id,
  requestId,
});

/**
 * The people of the tree. Members read, editors write, admins delete and
 * restore (`PersonPolicy`). A member never reads a living person's `address`
 * or `contact`, nor any person's `accountId` or `notes`, in a person or in
 * its history.
 */
@ApiTags('people')
@ApiBearerAuth()
@Controller('people')
export class PeopleController {
  constructor(
    private readonly people: PeopleService,
    private readonly policy: PersonPolicy,
    private readonly branches: BranchesService,
  ) {}

  /**
   * List people
   *
   * @remarks Searches every name, with or without the surname, and Hán
   * characters. `deleted=true` lists the deleted instead: admins only.
   * Ordered by generation unless `sortBy` says otherwise. `branch` keeps
   * the people of that branch, its sub-branches' included (404 for none).
   */
  @Can(PersonPolicy, 'read')
  @Get()
  async list(
    @CurrentUser() user: User,
    @Query({ schema: listPeopleSchema }) query: ListPeople,
  ) {
    if (query.deleted && !this.policy.remove(user)) {
      throw new ForbiddenException('Only an admin lists deleted people');
    }
    const { branch, ...filters } = query;
    const page = await this.people.list({
      ...filters,
      presence: query.deleted ? 'deleted' : 'live',
      ...(branch ? { ids: await this.branches.membersOf(branch) } : {}),
    });
    return toPersonPage(page, (person) => this.policy.visibility(user, person));
  }

  /**
   * One person
   *
   * @remarks A member's answer leaves out `notes` and `accountId`, and a
   * living person's `address` and `contact`.
   */
  @Can(PersonPolicy, 'read')
  @Get(':id')
  async get(
    @CurrentUser() user: User,
    @Param('id', { schema: personIdSchema }) id: string,
  ) {
    const person = await this.people.get(id);
    return {
      ...toPersonResponse(person, this.policy.visibility(user, person)),
      branchId: await this.branches.branchOf(id),
    };
  }

  /**
   * A person's history
   *
   * @remarks Newest first. Each entry has the person as an editor saw it
   * before and after the change, without `address` and `contact` for a
   * member while the person lives, and without `accountId`, `notes` or
   * `actor` for a member ever: an actor may be the person's own account. A
   * deleted person's history is an admin's.
   */
  @Can(PersonPolicy, 'read')
  @Get(':id/history')
  async history(
    @CurrentUser() user: User,
    @Param('id', { schema: personIdSchema }) id: string,
    @Query({ schema: historySchema }) query: HistoryQuery,
  ) {
    const { person, page } = await this.people.history(
      id,
      this.policy.remove(user) ? 'any' : 'live',
      query,
    );
    const visible = this.policy.visibility(user, person);
    return {
      ...page,
      data: page.data.map((revision) => ({
        id: revision.id,
        action: revision.action,
        // Who changed a person may be its linked account (`PATCH
        // /me/person`), so the actor is as hidden as `accountId` is.
        ...(visible.account ? { actor: revision.actor } : {}),
        requestId: revision.requestId,
        before: revision.before && withoutHidden(revision.before, visible),
        after: revision.after && withoutHidden(revision.after, visible),
        createdAt: revision.createdAt.toISOString(),
      })),
    };
  }

  /** Add a person */
  @Can(PersonPolicy, 'edit')
  @Post()
  async create(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Body({ schema: createPersonSchema }) body: CreatePerson,
  ) {
    return toPersonResponse(
      await this.people.create(body, contextOf(user, requestId)),
      FULL_VIEW,
    );
  }

  /** Change a person's own fields */
  @Can(PersonPolicy, 'edit')
  @Patch(':id')
  async update(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Param('id', { schema: personIdSchema }) id: string,
    @Body({ schema: updatePersonSchema }) body: UpdatePerson,
  ) {
    return toPersonResponse(
      await this.people.update(id, body, contextOf(user, requestId)),
      FULL_VIEW,
    );
  }

  /**
   * Replace a person's names
   *
   * @remarks The whole set, in order: at least one, exactly one primary.
   */
  @Can(PersonPolicy, 'edit')
  @Put(':id/names')
  async replaceNames(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Param('id', { schema: personIdSchema }) id: string,
    @Body({ schema: replaceNamesSchema }) body: ReplaceNames,
  ) {
    return toPersonResponse(
      await this.people.replaceNames(
        id,
        body.names,
        contextOf(user, requestId),
      ),
      FULL_VIEW,
    );
  }

  /**
   * Delete a person
   *
   * @remarks Soft: an admin can restore it, and its history is kept.
   */
  @Can(PersonPolicy, 'remove')
  @Delete(':id')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Param('id', { schema: personIdSchema }) id: string,
  ) {
    await this.people.remove(id, contextOf(user, requestId));
  }

  /** Restore a deleted person; 409 when it is not deleted */
  @Can(PersonPolicy, 'remove')
  @Post(':id/restore')
  @HttpCode(200)
  async restore(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Param('id', { schema: personIdSchema }) id: string,
  ) {
    return toPersonResponse(
      await this.people.restore(id, contextOf(user, requestId)),
      FULL_VIEW,
    );
  }
}
