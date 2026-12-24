import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequestId } from '../logging/request-id.decorator.js';
import {
  type OwnPersonPatch,
  ownPersonPatchSchema,
} from '../people/people.schemas.js';
import { KinshipService } from '../kinship/kinship.service.js';
import { personIdSchema } from '../people/people.schemas.js';
import { PeopleService } from '../people/people.service.js';
import { FULL_VIEW, toPersonResponse } from '../people/person-response.js';
import type { User } from './user.js';

/**
 * The signed-in account's own person of the tree (*Linked account*). Any
 * approved account; one linked to no person hears 409 `ACCOUNT_NOT_LINKED`.
 */
@ApiTags('me')
@ApiBearerAuth()
@Can.Anyone()
@Controller('me')
export class MeController {
  constructor(
    private readonly people: PeopleService,
    private readonly kinships: KinshipService,
  ) {}

  /** Your person, whereabouts included */
  @Get('person')
  async person(@CurrentUser() user: User) {
    return toPersonResponse(await this.people.getLinked(user.id), FULL_VIEW);
  }

  /**
   * Change your own person
   *
   * @remarks `address`, `contact`, `hometown` and `bio`, recorded in the
   * person's history with you as the actor; no approval. Everything else
   * is an editor's.
   */
  @Patch('person')
  async updatePerson(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Body({ schema: ownPersonPatchSchema }) body: OwnPersonPatch,
  ) {
    return toPersonResponse(
      await this.people.updateOwn(user.id, body, {
        actorId: user.id,
        requestId,
      }),
      FULL_VIEW,
    );
  }

  /**
   * What you and another person call each other
   *
   * @remarks As `GET /people/:id/kinship/:otherId` from your own person:
   * `term` is what you call them.
   */
  @Get('kinship/:otherId')
  async kinship(
    @CurrentUser() user: User,
    @Param('otherId', { schema: personIdSchema }) otherId: string,
  ) {
    const own = await this.people.getLinked(user.id);
    return this.kinships.between(own.id, otherId, user);
  }
}
