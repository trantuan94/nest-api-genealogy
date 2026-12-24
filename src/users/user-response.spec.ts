import { toUserResponse } from './user-response.js';
import type { User } from './user.js';

describe('toUserResponse', () => {
  it('names every field it publishes, and nothing a row may carry besides', () => {
    const row = {
      id: 'u-1',
      email: 'an@example.com',
      displayName: 'An',
      role: 'member',
      status: 'active',
      remindersEnabled: true,
      passwordChangedAt: new Date('2026-12-01T00:00:00Z'),
      createdAt: new Date('2026-12-01T00:00:00Z'),
      updatedAt: new Date('2026-12-02T00:00:00Z'),
      passwordHash: 'scrypt$…',
    } as User;

    expect(toUserResponse(row)).toEqual({
      id: 'u-1',
      email: 'an@example.com',
      displayName: 'An',
      role: 'member',
      status: 'active',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-02T00:00:00.000Z',
    });
  });
});
