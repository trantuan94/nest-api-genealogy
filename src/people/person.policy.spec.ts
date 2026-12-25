import type { Role } from '../users/roles.js';
import type { User } from '../users/user.js';
import { FULL_VIEW, withoutHidden } from './person-response.js';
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
      editorial: false,
    });
    expect(policy.visibility(user('editor'), { isLiving: true })).toEqual({
      sensitive: true,
      account: true,
      editorial: true,
    });
    expect(policy.readAccount(null)).toBe(false);
    expect(policy.readAccount(user('editor', 'pending'))).toBe(false);
  });

  it('keeps the notes on a person from the member it is linked to', () => {
    expect(policy.ownVisibility(user('member'))).toEqual({
      sensitive: true,
      account: true,
      editorial: false,
    });
    expect(policy.ownVisibility(user('editor')).editorial).toBe(true);
    expect(policy.readNotes(user('editor', 'pending'))).toBe(false);
  });
});

describe('withoutHidden', () => {
  const view = {
    surname: 'Nguyễn',
    address: 'a',
    contact: 'c',
    accountId: 'u',
    notes: 'n',
  };

  it.each([
    ['sensitive', ['address', 'contact']],
    ['account', ['accountId']],
    ['editorial', ['notes']],
  ] as const)(
    'leaves out, rather than nulling, what a reader without %s may not see',
    (hidden, fields) => {
      const seen = withoutHidden(view, { ...FULL_VIEW, [hidden]: false });
      expect(Object.keys(seen)).toEqual(
        Object.keys(view).filter((key) => !fields.some((f) => f === key)),
      );
    },
  );

  it('leaves a full view as it is', () => {
    expect(withoutHidden(view, FULL_VIEW)).toEqual(view);
  });
});
