import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { PeopleModule } from '../people/people.module.js';
import { UsersModule } from '../users/users.module.js';
import { ReminderJob } from './reminder-job.js';
import { ReminderSchedule } from './reminder-schedule.js';
import { RemindersController } from './reminders.controller.js';
import { RemindersRepository } from './reminders.repository.js';

/**
 * Giỗ reminders by email: the daily job, and the unsubscribe link each mail
 * carries. `Mailer` comes from `MailingModule`.
 */
@Module({
  imports: [ScheduleModule.forRoot(), PeopleModule, UsersModule],
  controllers: [RemindersController],
  providers: [RemindersRepository, ReminderJob, ReminderSchedule],
})
export class RemindersModule {}
