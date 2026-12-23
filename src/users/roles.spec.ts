import { hasAtLeast, ROLES, type Role } from './roles.js';
import { UserPolicy } from './user.policy.js';
import type { User } from './user.js';

const as = (role: Role) => ({ role, status: 'active' as const });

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

  it.each(['pending', 'disabled'] as const)(
    'gives a %s account no role, whatever it holds',
    (status) => {
      for (const role of ROLES) {
        expect(hasAtLeast({ role: 'admin', status }, role)).toBe(false);
      }
    },
  );

  it('gives a guest no role', () => {
    for (const role of ROLES) {
      expect(hasAtLeast(null, role)).toBe(false);
      expect(hasAtLeast(undefined, role)).toBe(false);
    }
  });
});

describe('UserPolicy', () => {
  const policy = new UserPolicy();
  const user = (role: Role) => ({ role, status: 'active' }) as User;

  it('lets only an admin manage accounts', () => {
    expect(policy.manage(user('admin'))).toBe(true);
    expect(policy.manage(user('editor'))).toBe(false);
    expect(policy.manage(user('member'))).toBe(false);
    expect(policy.manage(null)).toBe(false);
  });

  it('lets an editor or an admin review registrations', () => {
    expect(policy.review(user('admin'))).toBe(true);
    expect(policy.review(user('editor'))).toBe(true);
    expect(policy.review(user('member'))).toBe(false);
    expect(policy.review(null)).toBe(false);
  });

  it.each([
    ['admin', 'member', true],
    ['admin', 'editor', true],
    ['admin', 'admin', true],
    ['editor', 'member', true],
    ['editor', 'editor', false],
    ['editor', 'admin', false],
    ['member', 'member', false],
  ] as const)(
    'lets an %s grant %s on approval: %s',
    (held, granted, expected) => {
      expect(policy.grant(user(held), granted)).toBe(expected);
    },
  );
});
