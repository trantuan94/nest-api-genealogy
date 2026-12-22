import { signUpSchema } from '../auth/auth.schemas.js';
import { changeRoleSchema, listUsersSchema } from './users.schemas.js';

describe('user and auth schemas', () => {
  it('pages users with defaults, and refuses an unknown key or role', () => {
    expect(listUsersSchema.parse({})).toEqual({ page: 1, limit: 20 });
    expect(listUsersSchema.safeParse({ limit: '101' }).success).toBe(false);
    expect(listUsersSchema.safeParse({ role: 'owner' }).success).toBe(false);
    expect(listUsersSchema.safeParse({ admin: 'true' }).success).toBe(false);
  });

  it('takes only the three roles', () => {
    for (const role of ['member', 'editor', 'admin']) {
      expect(changeRoleSchema.safeParse({ role }).success).toBe(true);
    }
    expect(changeRoleSchema.safeParse({ role: 'editors' }).success).toBe(false);
  });

  it('refuses a short password, and a role chosen at sign-up', () => {
    const valid = {
      email: 'an@example.com',
      password: '12345678',
      displayName: 'An',
    };
    expect(signUpSchema.safeParse(valid).success).toBe(true);
    expect(
      signUpSchema.safeParse({ ...valid, password: '1234567' }).success,
    ).toBe(false);
    expect(signUpSchema.safeParse({ ...valid, role: 'admin' }).success).toBe(
      false,
    );
  });
});
