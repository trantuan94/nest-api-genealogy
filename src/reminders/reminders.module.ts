import { Module } from '@nestjs/common';
import { SmtpCheck } from '../mail/smtp-check.js';
import { UsersModule } from '../users/users.module.js';
import { RemindersController } from './reminders.controller.js';

/**
 * Giỗ reminders by email: the unsubscribe link a reminder carries, and the
 * startup check of the SMTP server they go through. `Mailer` comes from the
 * global `MailModule` (`app.module.ts`).
 */
@Module({
  imports: [UsersModule],
  controllers: [RemindersController],
  providers: [SmtpCheck],
})
export class RemindersModule {}
