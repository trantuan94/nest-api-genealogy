import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { RemindersController } from './reminders.controller.js';

/**
 * Giỗ reminders by email: the unsubscribe link a reminder carries.
 */
@Module({
  imports: [UsersModule],
  controllers: [RemindersController],
})
export class RemindersModule {}
