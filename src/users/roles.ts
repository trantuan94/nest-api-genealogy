/**
 * The roles, least to most privileged. Each includes what the ones before it
 * may do:
 *
 * - `member`: reads the genealogy.
 * - `editor`: also adds, changes and removes genealogy data.
 * - `admin`: also manages accounts (lists them, changes roles, disables).
 */
export const ROLES = ['member', 'editor', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_RANK: Readonly<Record<Role, number>> = {
  member: 0,
  editor: 1,
  admin: 2,
};

/** Whether `user` holds `role` or one above it. A guest holds none. */
export const hasAtLeast = (
  user: { role: Role } | null | undefined,
  role: Role,
): boolean => !!user && ROLE_RANK[user.role] >= ROLE_RANK[role];
