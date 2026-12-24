import type { Role } from './roles.js';
import type { UserStatus } from './users.table.js';

/** An account as everything outside `UsersRepository` sees it: no password hash. */
export interface User {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  status: UserStatus;
  /** Asked for giỗ reminders by email (`PUT /me/reminders`). */
  remindersEnabled: boolean;
  /** Null until the password first changes. */
  passwordChangedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Emails are compared trimmed and lowercased, and stored that way. */
export const normalizeEmail = (email: string): string =>
  email.trim().toLowerCase();
