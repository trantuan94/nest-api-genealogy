import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import type { Env } from '../config/env.js';
import { ReminderJob } from './reminder-job.js';

/** What a reminder cannot go out without. */
const NEEDED = [
  'MAIL_HOST',
  'MAIL_FROM',
  'PUBLIC_URL',
  'REMINDERS_SECRET',
] as const;

export const REMINDER_JOB = 'giỗ-reminders';

/**
 * Runs `ReminderJob` on `REMINDERS_CRON`, Vietnam time. Off, with a warning
 * naming what is missing, unless everything a reminder needs is configured;
 * the application starts either way. Every instance runs it: the claims
 * decide who sends (`RemindersRepository.claim`).
 */
@Injectable()
export class ReminderSchedule
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(ReminderSchedule.name);
  private readonly stopping = new AbortController();
  private running: Promise<void> = Promise.resolve();

  constructor(
    private readonly job: ReminderJob,
    private readonly registry: SchedulerRegistry,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.get('REMINDERS_ENABLED', { infer: true })) {
      this.logger.log('Giỗ reminders are off: REMINDERS_ENABLED is false');
      return;
    }
    const missing = NEEDED.filter(
      (key) => !this.config.get(key, { infer: true }),
    );
    if (missing.length > 0) {
      this.logger.warn({ missing }, 'Giỗ reminders are off: not configured');
      return;
    }
    // RFC 8058: a one-click unsubscribe is an https link.
    if (
      !this.config.get('PUBLIC_URL', { infer: true })?.startsWith('https://')
    ) {
      this.logger.warn('Giỗ reminders are off: PUBLIC_URL is not https');
      return;
    }
    const cron = this.config.get('REMINDERS_CRON', { infer: true });
    this.registry.addCronJob(
      REMINDER_JOB,
      CronJob.from({
        cronTime: cron,
        timeZone: 'Asia/Ho_Chi_Minh',
        // A run still going when the next is due: that one is skipped.
        waitForCompletion: true,
        onTick: () => this.tick(),
        start: true,
      }),
    );
    this.logger.log({ cron }, 'Giỗ reminders are scheduled');
  }

  /** Before the database and the mailer close: lets the mail in hand finish. */
  async onModuleDestroy(): Promise<void> {
    this.stopping.abort();
    await this.running;
  }

  /** One run, its outcome logged; never rejects. */
  tick(): Promise<void> {
    if (this.stopping.signal.aborted) return Promise.resolve();
    this.running = this.job.run(new Date(), this.stopping.signal).then(
      (run) => this.logger.log({ ...run }, 'Giỗ reminders ran'),
      (error: unknown) =>
        this.logger.error({ err: error }, 'Giỗ reminders could not run'),
    );
    return this.running;
  }
}
