import { hasAtLeast, ROLES, type Role } from './roles.js';
import { UserPolicy } from './user.policy.js';
import type { User } from './user.js';

const as = (role: Role) => ({ role });

describe('hasAtLeast', () => {
  it.each([
    ['member', 'member', true],
    ['member', 'editor', false],
    ['member', 'admin', false],
    ['editor', 'member', true],
    ['editor', 'editor', true],
    ['editor', 'admin', false],
    ['admin', 'member', true],
    ['admin', 'editor', true],
    ['admin', 'admin', true],
  ] as const)('%s holds %s: %s', (held, needed, expected) => {
    expect(hasAtLeast(as(held), needed)).toBe(expected);
  });

  it('gives a guest no role', () => {
    for (const role of ROLES) {
      expect(hasAtLeast(null, role)).toBe(false);
      expect(hasAtLeast(undefined, role)).toBe(false);
    }
  });
});

describe('UserPolicy', () => {
  const policy = new UserPolicy();
  const user = (role: Role) => ({ role }) as User;

  it('lets only an admin manage accounts', () => {
    expect(policy.manage(user('admin'))).toBe(true);
    expect(policy.manage(user('editor'))).toBe(false);
    expect(policy.manage(user('member'))).toBe(false);
    expect(policy.manage(null)).toBe(false);
  });
});
