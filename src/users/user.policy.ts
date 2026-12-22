import { Policy } from '@nestjs/authorization';
import { hasAtLeast } from './roles.js';
import type { User } from './user.js';

/** Who may administer accounts. No `before()`: an admin is held to these too. */
@Policy()
export class UserPolicy {
  /** List, read, change the role or the status of any account. */
  manage(user: User | null): boolean {
    return hasAtLeast(user, 'admin');
  }
}
