import { Body, Controller, Get, Param, Patch, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequestId } from '../logging/request-id.decorator.js';
import { KinshipService } from '../kinship/kinship.service.js';
import {
  type OwnPersonPatch,
  ownPersonPatchSchema,
  personIdSchema,
} from '../people/people.schemas.js';
import { PeopleService } from '../people/people.service.js';
import { PersonPolicy } from '../people/person.policy.js';
import { toPersonResponse } from '../people/person-response.js';
import type { User } from './user.js';
import { type Reminders, remindersSchema } from './users.schemas.js';
import { UsersService } from './users.service.js';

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
    private readonly users: UsersService,
    private readonly policy: PersonPolicy,
  ) {}

  /**
   * Whether you get giỗ reminders by email
   *
   * @remarks Off until you turn it on. Any approved account may: one linked to
   * no person is reminded of nothing until it is linked.
   */
  @Get('reminders')
  reminders(@CurrentUser() user: User): Reminders {
    return { enabled: user.remindersEnabled };
  }

  /**
   * Turn giỗ reminders on or off
   *
   * @remarks You are reminded a few days ahead, in one mail, of the giỗ of
   * your ancestors, your spouse and your spouse's ancestors. Every mail
   * carries a link that turns them off again.
   */
  @Put('reminders')
  async setReminders(
    @CurrentUser() user: User,
    @Body({ schema: remindersSchema }) body: Reminders,
  ): Promise<Reminders> {
    await this.users.setReminders(user.id, body.enabled);
    return { enabled: body.enabled };
  }

  /**
   * Your person, whereabouts included
   *
   * @remarks `notes` are the editors' own, and left out for a member.
   */
  @Get('person')
  async person(@CurrentUser() user: User) {
    return toPersonResponse(
      await this.people.getLinked(user.id),
      this.policy.ownVisibility(user),
    );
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
      this.policy.ownVisibility(user),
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
