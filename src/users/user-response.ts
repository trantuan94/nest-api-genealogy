import type { PaginatedResult } from '../database/base-pg.repository.js';
import type { User } from './user.js';

/**
 * An account as a response carries it, field by field: a column added to
 * `users` is published only once it is named here.
 */
export const toUserResponse = (user: User) => ({
  id: user.id,
  email: user.email,
  displayName: user.displayName,
  role: user.role,
  status: user.status,
  createdAt: user.createdAt.toISOString(),
  updatedAt: user.updatedAt.toISOString(),
});
export type UserResponse = ReturnType<typeof toUserResponse>;

export const toUserPage = (page: PaginatedResult<User>) => ({
  ...page,
  data: page.data.map(toUserResponse),
});
