import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { MailTransport, SmtpTransport } from '@nestjs/mail';

/**
 * At startup, connects to the configured SMTP server, authenticates and says
 * QUIT (`SmtpTransport.verify`), and logs the outcome: a wrong host, port,
 * TLS setting or password shows in the first lines of the log rather than
 * on the first reminder days later. Never awaited and never fatal: the
 * application starts either way. Nothing to check without `MAIL_HOST`.
 */
@Injectable()
export class SmtpCheck implements OnApplicationBootstrap {
  private readonly logger = new Logger(SmtpCheck.name);

  constructor(private readonly transport: MailTransport) {}

  onApplicationBootstrap(): void {
    void this.check();
  }

  /** Resolves once the outcome is logged; never rejects. */
  async check(): Promise<void> {
    if (!(this.transport instanceof SmtpTransport)) return;
    try {
      await this.transport.verify();
      this.logger.log('The SMTP server accepted the connection and the login');
    } catch (error) {
      this.logger.warn(
        { err: error },
        'The SMTP server could not be reached or refused the login: no mail will be delivered',
      );
    }
  }
}
