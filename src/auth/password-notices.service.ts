import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Mailer } from '@nestjs/mail';
import type { Env } from '../config/env.js';
import { mailFailureOf, mayHaveGone } from '../mail/mail-error.js';
import type { User } from '../users/user.js';
import { passwordNoticeMail } from './password-notice-mail.js';

/**
 * Mails "your password was changed" to the account it happened to, so an
 * owner who did not do it learns of it. In the background, once the change is
 * committed: a mail that fails is logged and undoes nothing. Sends nothing
 * where mail is not configured.
 */
@Injectable()
export class PasswordNotices implements OnModuleDestroy {
  private readonly logger = new Logger(PasswordNotices.name);
  private readonly inFlight = new Set<Promise<void>>();
  private readonly isOn: boolean;

  constructor(
    private readonly mailer: Mailer,
    config: ConfigService<Env, true>,
  ) {
    this.isOn = Boolean(
      config.get('MAIL_HOST', { infer: true }) &&
      config.get('MAIL_FROM', { infer: true }),
    );
  }

  /** Returns at once. `user` as the change left it. */
  send(user: User): void {
    if (!this.isOn) return;
    const work = this.deliver(user);
    this.inFlight.add(work);
    void work.finally(() => this.inFlight.delete(work));
  }

  /** The mails in flight go out before the application, or a command, ends. */
  async onModuleDestroy(): Promise<void> {
    await Promise.all(this.inFlight);
  }

  /** Never rejects. */
  private async deliver(user: User): Promise<void> {
    try {
      await this.mailer.send({
        to: user.email,
        retry: { retryIf: (error) => !mayHaveGone(error) },
        ...passwordNoticeMail(user.passwordChangedAt ?? new Date()),
      });
    } catch (error) {
      this.logger.error(
        { userId: user.id, reason: mailFailureOf(error, user.email) },
        'A password change notice was not sent',
      );
    }
  }
}
