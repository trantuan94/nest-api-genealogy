import { Injectable, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthenticationModule, PasswordHasher } from '@nestjs/authentication';
import { type Env, envSchema } from '../config/env.js';
import { DatabaseModule } from '../database/database.module.js';
import { MailingModule } from '../mail/mailing.module.js';
import { normalizeEmail, type User } from '../users/user.js';
import { UsersRepository } from '../users/users.repository.js';
import { mayHoldSession } from '../users/users.table.js';
import { PASSWORD_MAX, PASSWORD_MIN, newPassword } from './auth.schemas.js';
import {
  authenticationEnvOf,
  authenticationOptionsFor,
} from './authentication-options.js';
import { CredentialsService } from './credentials.service.js';
import { PasswordNotices } from './password-notices.service.js';
import { DrizzleRefreshTokenStore } from './refresh-token.store.js';

/** Why the command refuses, in words for whoever ran it. */
export class PasswordCommandError extends Error {}

/**
 * `npm run password:reset` (`src/password-reset.ts`): a new password for an
 * account whose owner cannot get a link, set by whoever runs the server. It
 * does what a reset link does — every token ended, a notice mailed, role and
 * status left alone.
 */
@Injectable()
export class PasswordCommand {
  constructor(
    private readonly users: UsersRepository,
    private readonly hasher: PasswordHasher,
    private readonly credentials: CredentialsService,
  ) {}

  /** The account to act on, checked before a password is asked for. */
  async accountOf(email: string): Promise<User> {
    const found = await this.users.findCredentials(normalizeEmail(email));
    if (!found) throw new PasswordCommandError(`No account has ${email}`);
    if (!mayHoldSession(found.user.status)) {
      throw new PasswordCommandError(
        `${found.user.email} is ${found.user.status}: enable it first (PATCH /users/:id/status), a password would not let it in`,
      );
    }
    return found.user;
  }

  async setPassword(account: User, password: string): Promise<void> {
    if (!newPassword.safeParse(password).success) {
      throw new PasswordCommandError(
        `A password has ${PASSWORD_MIN} to ${PASSWORD_MAX} characters`,
      );
    }
    await this.credentials.replacePassword(
      account.id,
      await this.hasher.hash(password),
    );
  }
}

/** What the command needs and no more: no HTTP, no Redis, no reminder job. */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validationSchema: envSchema }),
    DatabaseModule,
    MailingModule,
    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        authenticationOptionsFor({
          ...authenticationEnvOf(config),
          // No reset links from here, so nothing to handle them.
          MAIL_HOST: undefined,
        }),
    }),
  ],
  providers: [
    UsersRepository,
    DrizzleRefreshTokenStore,
    CredentialsService,
    PasswordNotices,
    PasswordCommand,
  ],
})
export class PasswordCommandModule {}
