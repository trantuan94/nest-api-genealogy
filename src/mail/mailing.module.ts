import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MailModule } from '@nestjs/mail';
import type { Env } from '../config/env.js';
import { mailOptionsFor } from './mail-options.js';
import { SmtpCheck } from './smtp-check.js';

/**
 * Mail for the whole application: `Mailer` in every module (`MailModule` is
 * global) — SMTP when `MAIL_HOST` is set, else a transport that only logs
 * (`mail-options.ts`) — and the startup check of that SMTP server.
 */
@Module({
  imports: [
    MailModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        mailOptionsFor({
          MAIL_HOST: config.get('MAIL_HOST', { infer: true }),
          MAIL_PORT: config.get('MAIL_PORT', { infer: true }),
          MAIL_USER: config.get('MAIL_USER', { infer: true }),
          MAIL_PASSWORD: config.get('MAIL_PASSWORD', { infer: true }),
          MAIL_FROM: config.get('MAIL_FROM', { infer: true }),
        }),
    }),
  ],
  providers: [SmtpCheck],
})
export class MailingModule {}
