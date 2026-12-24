import {
  ConflictException,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AuthenticationRegistry,
  type PasswordResetAccount,
  type PasswordResetHandler,
  type PasswordResetLink,
  PasswordResetService,
} from '@nestjs/authentication';
import { Mailer } from '@nestjs/mail';
import type { Env } from '../config/env.js';
import { mailFailureOf, mayHaveGone } from '../mail/mail-error.js';
import { UsersRepository } from '../users/users.repository.js';
import { mayHoldSession } from '../users/users.table.js';
import { CredentialsService } from './credentials.service.js';
import { DrizzleEmailTokenStore } from './email-token.store.js';
import { passwordResetMail } from './password-reset-mail.js';
import {
  passwordResetProblems,
  passwordResetUrl,
  passwordResetEnvOf,
} from './password-reset-options.js';

/**
 * Reset mails an account gets while their links live, an hour: whoever asks,
 * and from wherever, nobody's mailbox is filled through this service.
 */
export const MAX_RESET_MAILS = 3;

/** The same, with the links a new password has killed since. */
export const MAX_RESET_MAILS_IN_ALL = 6;

/**
 * "Forgot your password?" (GLOSSARY.md → *Password reset*, ADR-0008) over
 * `@nestjs/authentication`'s `PasswordResetService`, which owns the links:
 * random, stored hashed, used once, and dead once the password or the
 * address changes. What is this service's own: whose password may be reset,
 * the mail, how many go out, and storing the new password.
 *
 * Off, with a warning at startup, unless mail and a private `PUBLIC_URL` are
 * configured: every request then answers 503, whatever the address.
 */
@Injectable()
export class PasswordResets
  implements PasswordResetHandler, OnApplicationBootstrap
{
  private readonly logger = new Logger(PasswordResets.name);
  private readonly problems: string[];

  constructor(
    private readonly resets: PasswordResetService,
    private readonly users: UsersRepository,
    private readonly credentials: CredentialsService,
    private readonly tokens: DrizzleEmailTokenStore,
    private readonly mailer: Mailer,
    registry: AuthenticationRegistry,
    config: ConfigService<Env, true>,
  ) {
    const env = passwordResetEnvOf(config);
    this.problems = passwordResetProblems(env);
    // The module takes the option and the handler together, or neither.
    if (passwordResetUrl(env)) {
      registry.registerHandler('passwordReset', this);
    }
  }

  onApplicationBootstrap(): void {
    if (!this.isOn) {
      this.logger.warn(
        { problems: this.problems },
        'Resetting a password by email is off',
      );
    }
  }

  /** Mails a link if the address has an account; returns before it is known. */
  request(email: string): void {
    this.assertOn();
    this.resets.request(email);
  }

  /** Whether the link was good and the password is now `password`. */
  async reset(token: string, password: string): Promise<boolean> {
    this.assertOn();
    try {
      return (await this.resets.reset(token, password)) !== null;
    } catch (error) {
      // Disabled since the link was checked: as if it had been before.
      if (error instanceof ConflictException) return false;
      throw error;
    }
  }

  get isOn(): boolean {
    return this.problems.length === 0;
  }

  private assertOn(): void {
    if (!this.isOn) {
      throw new ServiceUnavailableException(
        'Resetting a password by email is not configured',
      );
    }
  }

  /** A `pending` account too, which stays pending; never a disabled one. */
  async findUser(email: string): Promise<PasswordResetAccount | null> {
    const found = await this.users.findCredentials(email);
    if (!found || !mayHoldSession(found.user.status)) return null;
    return {
      id: found.user.id,
      email: found.user.email,
      passwordHash: found.passwordHash,
    };
  }

  /** A mail that fails is logged here: the package would log its address and link. */
  async send({ userId, email, url }: PasswordResetLink): Promise<void> {
    const token = new URL(url).searchParams.get('token')!;
    const kept = await this.tokens.keepWithin(
      { live: MAX_RESET_MAILS, total: MAX_RESET_MAILS_IN_ALL },
      userId,
      token,
      'password-reset',
    );
    if (!kept) {
      this.logger.warn({ userId }, 'Too many password reset mails: not sent');
      return;
    }
    try {
      await this.mailer.send({
        to: email,
        retry: { retryIf: (error) => !mayHaveGone(error) },
        ...passwordResetMail(url),
      });
    } catch (error) {
      this.logger.error(
        { userId, reason: mailFailureOf(error, email) },
        'A password reset mail was not sent',
      );
      // A link nobody received must not count against the next request.
      if (!mayHaveGone(error)) await this.tokens.discard(token);
    }
  }

  updatePassword(userId: string, passwordHash: string): Promise<void> {
    return this.credentials.replacePassword(userId, passwordHash);
  }
}
