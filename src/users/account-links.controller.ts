import { Body, Controller, Delete, HttpCode, Param, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequestId } from '../logging/request-id.decorator.js';
import { type LinkPerson, linkPersonSchema } from '../people/people.schemas.js';
import { PeopleService } from '../people/people.service.js';
import { FULL_VIEW, toPersonResponse } from '../people/person-response.js';
import { PersonPolicy } from '../people/person.policy.js';
import type { User } from './user.js';
import { userIdSchema } from './users.schemas.js';
import { UsersService } from './users.service.js';

/**
 * Which person of the tree an account is (*Linked account*): editors and
 * admins, as for any change to a person (`PersonPolicy.edit`). Each link
 * and unlink is recorded in the person's history.
 */
@ApiTags('users')
@ApiBearerAuth()
@Can(PersonPolicy, 'edit')
@Controller('users')
export class AccountLinksController {
  constructor(
    private readonly users: UsersService,
    private readonly people: PeopleService,
  ) {}

  /**
   * Link an account to a person
   *
   * @remarks A live, living person (404, 400). 409 when the account or the
   * person is linked to someone else: unlink first. Linking the same pair
   * again changes nothing.
   */
  @Put(':id/person')
  async link(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Param('id', { schema: userIdSchema }) id: string,
    @Body({ schema: linkPersonSchema }) body: LinkPerson,
  ) {
    await this.users.get(id);
    return toPersonResponse(
      await this.people.link({
        personId: body.personId,
        accountId: id,
        context: { actorId: user.id, requestId },
      }),
      FULL_VIEW,
    );
  }

  /** Unlink an account from its person; nothing when it has none */
  @Delete(':id/person')
  @HttpCode(204)
  async unlink(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Param('id', { schema: userIdSchema }) id: string,
  ) {
    await this.users.get(id);
    await this.people.unlink(id, { actorId: user.id, requestId });
  }
}
