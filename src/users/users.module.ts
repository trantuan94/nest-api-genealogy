import { Module } from '@nestjs/common';
import { PendingAccountsController } from './pending-accounts.controller.js';
import { UserPolicy } from './user.policy.js';
import { UsersController } from './users.controller.js';
import { UsersRepository } from './users.repository.js';
import { UsersService } from './users.service.js';

@Module({
  controllers: [UsersController, PendingAccountsController],
  providers: [UsersRepository, UsersService, UserPolicy],
  exports: [UsersService, UsersRepository],
})
export class UsersModule {}
