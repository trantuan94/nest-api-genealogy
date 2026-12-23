import { Policy } from '@nestjs/authorization';
import { hasAtLeast } from '../users/roles.js';
import type { User } from '../users/user.js';
import type { Person } from './person.js';

/**
 * Who may do what to the people of the tree: members read, editors write,
 * admins delete and restore. No `before()`: an admin is held to these too.
 */
@Policy()
export class PersonPolicy {
  read(user: User | null): boolean {
    return hasAtLeast(user, 'member');
  }

  edit(user: User | null): boolean {
    return hasAtLeast(user, 'editor');
  }

  /** Delete, restore, and list the deleted. */
  remove(user: User | null): boolean {
    return hasAtLeast(user, 'admin');
  }

  /**
   * Read `address` and `contact`: an editor always, a member only once the
   * person has died. A living relative's whereabouts are not every member's.
   */
  readSensitive(user: User | null, person: Pick<Person, 'isLiving'>): boolean {
    return hasAtLeast(user, 'editor') || (!person.isLiving && this.read(user));
  }
}
