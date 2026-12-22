import { Injectable } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { normalizeEmail, type User } from '../users/user.js';
import { UsersRepository } from '../users/users.repository.js';

@Injectable()
export class CredentialsService {
  constructor(
    private readonly users: UsersRepository,
    private readonly passwordHasher: PasswordHasher,
  ) {}

  /**
   * The account, or null. The password is checked FIRST, against a dummy hash
   * when there is no account, so an unknown email takes as long as a wrong
   * password; a disabled account answers the same way.
   */
  async verify(email: string, password: string): Promise<User | null> {
    const found = await this.users.findCredentials(normalizeEmail(email));
    const valid = await this.passwordHasher.verify(
      password,
      found?.passwordHash,
    );
    if (!valid || !found || found.user.status !== 'active') return null;
    if (this.passwordHasher.needsRehash(found.passwordHash)) {
      await this.users.updateById(found.user.id, {
        passwordHash: await this.passwordHasher.hash(password),
      });
    }
    return found.user;
  }

  /** Whether `password` is the account's current one. */
  async matches(userId: string, password: string): Promise<boolean> {
    const hash = await this.users.findPasswordHash(userId);
    return this.passwordHasher.verify(password, hash);
  }

  async replacePassword(userId: string, password: string): Promise<void> {
    await this.users.updateById(userId, {
      passwordHash: await this.passwordHasher.hash(password),
    });
  }
}
