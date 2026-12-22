import { z } from 'zod';
import { ROLES } from './roles.js';
import { USER_STATUSES } from './users.table.js';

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
  status: z.enum(USER_STATUSES),
});
export type ChangeStatus = z.infer<typeof changeStatusSchema>;
