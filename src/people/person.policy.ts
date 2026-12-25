import { Policy } from '@nestjs/authorization';
import { hasAtLeast } from '../users/roles.js';
import type { User } from '../users/user.js';
import type { Person, PersonVisibility } from './person.js';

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

  /** Add many people at once from a file, and undo it. */
  import(user: User | null): boolean {
    return hasAtLeast(user, 'admin');
  }

  /** Take the whole tree away as a file, whereabouts and notes included. */
  export(user: User | null): boolean {
    return hasAtLeast(user, 'editor');
  }

  /**
   * Read `address` and `contact`: an editor always, a member only once the
   * person has died. A living relative's whereabouts are not every member's.
   */
  readSensitive(user: User | null, person: Pick<Person, 'isLiving'>): boolean {
    return hasAtLeast(user, 'editor') || (!person.isLiving && this.read(user));
  }

  /** Read which account a person is linked to: an editor's, dead or alive. */
  readAccount(user: User | null): boolean {
    return hasAtLeast(user, 'editor');
  }

  /** Read the notes on a person: an editor's, dead or alive. */
  readNotes(user: User | null): boolean {
    return hasAtLeast(user, 'editor');
  }

  /** What `user` sees of `person`. */
  visibility(
    user: User | null,
    person: Pick<Person, 'isLiving'>,
  ): PersonVisibility {
    return {
      sensitive: this.readSensitive(user, person),
      account: this.readAccount(user),
      editorial: this.readNotes(user),
    };
  }

  /** What `user` sees of its own linked person: all but the editors' notes. */
  ownVisibility(user: User | null): PersonVisibility {
    return { sensitive: true, account: true, editorial: this.readNotes(user) };
  }
}
