import { z } from 'zod';
import { personIdSchema } from '../people/people.schemas.js';
import { ROLES } from './roles.js';
import { SETTABLE_STATUSES, USER_STATUSES } from './users.table.js';

export const userIdSchema = z.uuid();

export const listUsersSchema = z.strictObject({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  searchKey: z.string().trim().max(100).optional(),
  role: z.enum(ROLES).optional(),
  status: z.enum(USER_STATUSES).optional(),
  sortBy: z.enum(['createdAt', 'email', 'displayName']).optional(),
  order: z.enum(['asc', 'desc']).optional(),
});
export type ListUsers = z.infer<typeof listUsersSchema>;

export const changeRoleSchema = z.strictObject({ role: z.enum(ROLES) });
export type ChangeRole = z.infer<typeof changeRoleSchema>;

export const changeStatusSchema = z.strictObject({
  status: z.enum(SETTABLE_STATUSES),
});
export type ChangeStatus = z.infer<typeof changeStatusSchema>;

export const listPendingSchema = listUsersSchema.pick({
  page: true,
  limit: true,
  searchKey: true,
});
export type ListPending = z.infer<typeof listPendingSchema>;

/** The role an approved account starts with; `member` unless said otherwise. */
export const approveSchema = z.strictObject({
  role: z.enum(ROLES).default('member'),
  /** The person of the tree the account is, linked on approval. */
  personId: personIdSchema.optional(),
});
export type Approve = z.infer<typeof approveSchema>;

/** Giỗ reminders by email, on or off (`PUT /me/reminders`). */
export const remindersSchema = z.strictObject({ enabled: z.boolean() });
export type Reminders = z.infer<typeof remindersSchema>;
