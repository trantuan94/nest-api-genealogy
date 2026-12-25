import type { Role } from '../users/roles.js';
import type { User } from '../users/user.js';
import { withoutHidden } from './person-response.js';
import { PersonPolicy } from './person.policy.js';

const policy = new PersonPolicy();
const user = (role: Role, status: User['status'] = 'active') =>
  ({ role, status }) as User;

describe('PersonPolicy', () => {
  it.each([
    ['member', true, false, false],
    ['editor', true, true, false],
    ['admin', true, true, true],
  ] as const)(
    'lets a %s read %s, edit %s, remove %s',
    (role, read, edit, remove) => {
      expect(policy.read(user(role))).toBe(read);
      expect(policy.edit(user(role))).toBe(edit);
      expect(policy.remove(user(role))).toBe(remove);
      expect(policy.export(user(role))).toBe(edit);
    },
  );

  it('lets a guest and a pending account do nothing', () => {
    for (const who of [null, user('admin', 'pending')]) {
      expect(policy.read(who)).toBe(false);
      expect(policy.readSensitive(who, { isLiving: false })).toBe(false);
    }
  });

  it("shows a living person's address and contact to an editor, not to a member", () => {
    expect(policy.readSensitive(user('member'), { isLiving: true })).toBe(
      false,
    );
    expect(policy.readSensitive(user('member'), { isLiving: false })).toBe(
      true,
    );
    expect(policy.readSensitive(user('editor'), { isLiving: true })).toBe(true);
    expect(policy.readSensitive(user('admin'), { isLiving: true })).toBe(true);
  });

  it("shows any person's linked account to an editor, never to a member", () => {
    expect(policy.visibility(user('member'), { isLiving: false })).toEqual({
      sensitive: true,
      account: false,
    });
    expect(policy.visibility(user('editor'), { isLiving: true })).toEqual({
      sensitive: true,
      account: true,
    });
    expect(policy.readAccount(null)).toBe(false);
    expect(policy.readAccount(user('editor', 'pending'))).toBe(false);
  });
});

describe('withoutHidden', () => {
  const view = {
    surname: 'Nguyễn',
    address: 'a',
    contact: 'c',
    accountId: 'u',
  };

  it('leaves the fields out, rather than nulling them, for a reader who may not see them', () => {
    expect(withoutHidden(view, { sensitive: false, account: false })).toEqual({
      surname: 'Nguyễn',
    });
    expect(withoutHidden(view, { sensitive: true, account: false })).toEqual({
      surname: 'Nguyễn',
      address: 'a',
      contact: 'c',
    });
    expect(withoutHidden(view, { sensitive: false, account: true })).toEqual({
      surname: 'Nguyễn',
      accountId: 'u',
    });
    expect(withoutHidden(view, { sensitive: true, account: true })).toEqual(
      view,
    );
  });
});
