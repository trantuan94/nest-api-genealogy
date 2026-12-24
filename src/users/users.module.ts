import { Module } from '@nestjs/common';
import { PeopleModule } from '../people/people.module.js';
import { AccountLinksController } from './account-links.controller.js';
import { MeController } from './me.controller.js';
import { PendingAccountsController } from './pending-accounts.controller.js';
import { UserPolicy } from './user.policy.js';
import { UsersController } from './users.controller.js';
import { UsersRepository } from './users.repository.js';
import { UsersService } from './users.service.js';

/**
 * Accounts: their administration, the registrations awaiting approval, and
 * which person of the tree each is. Imports `PeopleModule`, never the other
 * way round.
 */
@Module({
  imports: [PeopleModule],
  controllers: [
    UsersController,
    PendingAccountsController,
    AccountLinksController,
    MeController,
  ],
  providers: [UsersRepository, UsersService, UserPolicy],
  exports: [UsersService, UsersRepository],
})
export class UsersModule {}
