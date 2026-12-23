import { Policy } from '@nestjs/authorization';
import { hasAtLeast, type Role } from './roles.js';
import type { User } from './user.js';

/** Who may administer accounts. No `before()`: an admin is held to these too. */
@Policy()
export class UserPolicy {
  /** List, read, change the role or the status of any account. */
  manage(user: User | null): boolean {
    return hasAtLeast(user, 'admin');
  }

  /** List the registrations awaiting approval, approve or reject one. */
  review(user: User | null): boolean {
    return hasAtLeast(user, 'editor');
  }

  /**
   * Approve a registration AS `role`. An editor approves members only:
   * granting a role at or above one's own is an admin's.
   */
  grant(user: User | null, role: Role): boolean {
    return hasAtLeast(user, role === 'member' ? 'editor' : 'admin');
  }
}
