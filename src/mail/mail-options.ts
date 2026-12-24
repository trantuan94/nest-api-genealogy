import {
  LogMailTransport,
  type MailModuleOptions,
  SmtpTransport,
} from '@nestjs/mail';
import type { Env } from '../config/env.js';

export type MailEnv = Pick<
  Env,
  'MAIL_HOST' | 'MAIL_PORT' | 'MAIL_USER' | 'MAIL_PASSWORD' | 'MAIL_FROM'
>;

/**
 * `MailModule`'s options from the environment: SMTP when `MAIL_HOST` is set,
 * else `LogMailTransport`, which writes a mail to the log and delivers
 * nothing — so a machine with no mail server still starts. Port 465 is
 * implicit TLS; any other upgrades with STARTTLS, which `SmtpTransport`
 * requires by default.
 */
export const mailOptionsFor = (env: MailEnv): MailModuleOptions => ({
  transport: env.MAIL_HOST
    ? new SmtpTransport({
        host: env.MAIL_HOST,
        port: env.MAIL_PORT,
        auth:
          env.MAIL_USER && env.MAIL_PASSWORD
            ? { user: env.MAIL_USER, pass: env.MAIL_PASSWORD }
            : undefined,
      })
    : new LogMailTransport(),
  from: env.MAIL_FROM,
});
