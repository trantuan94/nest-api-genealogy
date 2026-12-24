import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { AuthorizationService, Can } from '@nestjs/authorization';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequestId } from '../logging/request-id.decorator.js';
import { PeopleService } from '../people/people.service.js';
import { toUserPage, toUserResponse } from './user-response.js';
import { UserPolicy } from './user.policy.js';
import type { User } from './user.js';
import {
  type Approve,
  approveSchema,
  type ListPending,
  listPendingSchema,
  userIdSchema,
} from './users.schemas.js';
import { UsersService } from './users.service.js';

/**
 * Registrations awaiting approval: editors and admins (`UserPolicy.review`).
 * Its own resource rather than `/users/…`: an editor reviews registrations
 * but manages no account, and `/users` is an admin's.
 */
@ApiTags('pending-accounts')
@ApiBearerAuth()
@Can(UserPolicy, 'review')
@Controller('pending-accounts')
export class PendingAccountsController {
  constructor(
    private readonly users: UsersService,
    private readonly people: PeopleService,
    private readonly authorization: AuthorizationService,
  ) {}

  /** Registrations awaiting approval, oldest first */
  @Get()
  async list(@Query({ schema: listPendingSchema }) query: ListPending) {
    return toUserPage(await this.users.listPending(query));
  }

  /**
   * Approve a registration
   *
   * @remarks The account becomes `active` with `role` (`member` by default).
   * An editor approves members only; an admin grants any role. 409 when the
   * account is not awaiting approval, which includes one another reviewer
   * decided first.
   *
   * With `personId`, the account is linked to that person in the same step:
   * a live, living person linked to no other account (404, 400, 409), or
   * the account stays pending. The answer carries `personId`, the person
   * the account is linked to, or null.
   */
  @Post(':id/approve')
  @HttpCode(200)
  async approve(
    @CurrentUser() reviewer: User,
    @RequestId() requestId: string | undefined,
    @Param('id', { schema: userIdSchema }) id: string,
    @Body({ schema: approveSchema }) body: Approve,
  ) {
    await this.authorization.authorize(
      UserPolicy,
      'grant',
      reviewer,
      body.role,
    );
    const link = body.personId
      ? {
          personId: body.personId,
          context: { actorId: reviewer.id, requestId },
        }
      : undefined;
    const approved = await this.users.approve(id, body.role, link);
    return {
      ...toUserResponse(approved),
      personId: await this.people.linkedPersonId(id),
    };
  }

  /**
   * Reject a registration
   *
   * @remarks The account becomes `disabled` and its sign-ins end. 409 when
   * it is not awaiting approval.
   */
  @Post(':id/reject')
  @HttpCode(200)
  async reject(@Param('id', { schema: userIdSchema }) id: string) {
    return toUserResponse(await this.users.reject(id));
  }
}
