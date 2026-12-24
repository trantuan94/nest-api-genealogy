import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequestId } from '../logging/request-id.decorator.js';
import { personIdSchema } from '../people/people.schemas.js';
import { FULL_VIEW, toPersonResponse } from '../people/person-response.js';
import { PersonPolicy } from '../people/person.policy.js';
import type { User } from '../users/user.js';
import {
  type GraphQuery,
  graphQuerySchema,
  type NewChild,
  newChildSchema,
  type NewSpouse,
  newSpouseSchema,
} from './tree.schemas.js';
import { TreeService } from './tree.service.js';
import { toUnionResponse } from './unions.controller.js';

/**
 * A person's family: adding a child or a spouse in one step, and the tree
 * around them. People in a graph follow the same rule as anywhere: a member
 * never reads a living person's address or contact.
 */
@ApiTags('people')
@ApiBearerAuth()
@Controller('people')
export class FamilyController {
  constructor(
    private readonly tree: TreeService,
    private readonly policy: PersonPolicy,
  ) {}

  /**
   * Add a child
   *
   * @remarks A new person, child of the union named in `unionId`, else of
   * this person's only union, else of a new union of this person alone. Its
   * generation follows from the parents; its lineage is suggested unless
   * given: a member's son or a child adopted by a member is a member, a
   * daughter's child or a stepchild is `out`.
   */
  @Can(PersonPolicy, 'edit')
  @Post(':id/children')
  async addChild(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Param('id', { schema: personIdSchema }) id: string,
    @Body({ schema: newChildSchema }) body: NewChild,
  ) {
    const { person, union } = await this.tree.addChild(id, body, {
      actorId: user.id,
      requestId,
    });
    return {
      person: toPersonResponse(person, FULL_VIEW),
      union: toUnionResponse(union),
    };
  }

  /**
   * Add a spouse
   *
   * @remarks A new person, in a new union with this one; `spouse` of a
   * member unless a lineage is given.
   */
  @Can(PersonPolicy, 'edit')
  @Post(':id/spouses')
  async addSpouse(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Param('id', { schema: personIdSchema }) id: string,
    @Body({ schema: newSpouseSchema }) body: NewSpouse,
  ) {
    const { person, union } = await this.tree.addSpouse(id, body, {
      actorId: user.id,
      requestId,
    });
    return {
      person: toPersonResponse(person, FULL_VIEW),
      union: toUnionResponse(union),
    };
  }

  /** A person's ancestors, `depth` generations up (at most 10) */
  @Can(PersonPolicy, 'read')
  @Get(':id/ancestors')
  ancestors(
    @CurrentUser() user: User,
    @Param('id', { schema: personIdSchema }) id: string,
    @Query({ schema: graphQuerySchema }) query: GraphQuery,
  ) {
    return this.graph(user, id, 'ancestors', query.depth);
  }

  /**
   * A person's descendants and their partners, `depth` generations down
   * (at most 10)
   */
  @Can(PersonPolicy, 'read')
  @Get(':id/descendants')
  descendants(
    @CurrentUser() user: User,
    @Param('id', { schema: personIdSchema }) id: string,
    @Query({ schema: graphQuerySchema }) query: GraphQuery,
  ) {
    return this.graph(user, id, 'descendants', query.depth);
  }

  private async graph(
    user: User,
    personId: string,
    direction: 'ancestors' | 'descendants',
    depth: number,
  ) {
    const { people, unions } = await this.tree.graph(
      personId,
      direction,
      depth,
    );
    return {
      personId,
      direction,
      depth,
      people: people.map((person) =>
        toPersonResponse(person, this.policy.visibility(user, person)),
      ),
      unions: unions.map(toUnionResponse),
    };
  }
}
