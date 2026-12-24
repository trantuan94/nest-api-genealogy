import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MailTransport, SmtpTransport } from '@nestjs/mail';
import type { Env } from '../config/env.js';

/**
 * At startup, connects to the configured SMTP server, authenticates and says
 * QUIT (`SmtpTransport.verify`), and logs the outcome: a wrong host, port,
 * TLS setting or password shows in the first lines of the log rather than
 * on the first reminder days later. Never awaited and never fatal: the
 * application starts either way. Says so when no login is configured, and
 * warns when `MAIL_FROM` is missing. Nothing to check without `MAIL_HOST`.
 */
@Injectable()
export class SmtpCheck implements OnApplicationBootstrap {
  private readonly logger = new Logger(SmtpCheck.name);

  constructor(
    private readonly transport: MailTransport,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onApplicationBootstrap(): void {
    void this.check();
  }

  /** Resolves once the outcome is logged; never rejects. */
  async check(): Promise<void> {
    if (!(this.transport instanceof SmtpTransport)) return;
    if (!this.config.get('MAIL_FROM', { infer: true })) {
      this.logger.warn('MAIL_FROM is not set: mail has no sender to go out as');
    }
    try {
      await this.transport.verify();
      this.logger.log(
        this.config.get('MAIL_USER', { infer: true })
          ? 'The SMTP server accepted the connection and the login'
          : 'The SMTP server accepted the connection; no login is configured',
      );
    } catch (error) {
      this.logger.warn(
        { err: error },
        'The SMTP server could not be reached or refused the login: no mail will be delivered',
      );
    }
  }
}
