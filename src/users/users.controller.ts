import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { toUserPage, toUserResponse } from './user-response.js';
import { UserPolicy } from './user.policy.js';
import {
  type ChangeRole,
  changeRoleSchema,
  type ChangeStatus,
  changeStatusSchema,
  type ListUsers,
  listUsersSchema,
  userIdSchema,
} from './users.schemas.js';
import { UsersService } from './users.service.js';

/** Account administration: admins only (`UserPolicy.manage`). */
@ApiTags('users')
@ApiBearerAuth()
@Can(UserPolicy, 'manage')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  /** List accounts */
  @Get()
  async list(@Query({ schema: listUsersSchema }) query: ListUsers) {
    return toUserPage(await this.users.list(query));
  }

  /** One account */
  @Get(':id')
  async get(@Param('id', { schema: userIdSchema }) id: string) {
    return toUserResponse(await this.users.get(id));
  }

  /**
   * Change an account's role
   *
   * @remarks Takes effect on the account's next request. 409 when it would
   * leave no active admin.
   */
  @Patch(':id/role')
  async changeRole(
    @Param('id', { schema: userIdSchema }) id: string,
    @Body({ schema: changeRoleSchema }) body: ChangeRole,
  ) {
    return toUserResponse(await this.users.changeRole(id, body.role));
  }

  /**
   * Enable or disable an account
   *
   * @remarks Disabling ends its sessions: its tokens are refused from the
   * next request. 409 when it would leave no active admin.
   */
  @Patch(':id/status')
  async changeStatus(
    @Param('id', { schema: userIdSchema }) id: string,
    @Body({ schema: changeStatusSchema }) body: ChangeStatus,
  ) {
    return toUserResponse(await this.users.setStatus(id, body.status));
  }
}
