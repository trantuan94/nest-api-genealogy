import { PasswordHasher, type TokenService } from '@nestjs/authentication';
import type { User } from '../users/user.js';
import type { UsersRepository } from '../users/users.repository.js';
import type { PasswordNotices } from './password-notices.service.js';
import { CredentialsService } from './credentials.service.js';

const hasher = new PasswordHasher({ logN: 10 });
const tokens = {} as TokenService;
const notices = {} as PasswordNotices;
const user = (status: User['status'] = 'active') =>
  ({ id: 'u-1', email: 'an@example.com', status }) as User;

const repositoryWith = (
  found: { user: User; passwordHash: string } | undefined,
) => {
  const findCredentials = vi.fn().mockResolvedValue(found);
  const updateById = vi.fn();
  return {
    repository: { findCredentials, updateById } as unknown as UsersRepository,
    findCredentials,
  };
};

describe('CredentialsService.verify', () => {
  it('answers the account for the right password, looked up by the normalized email', async () => {
    const { repository, findCredentials } = repositoryWith({
      user: user(),
      passwordHash: await hasher.hash('correct horse'),
    });
    const service = new CredentialsService(repository, hasher, tokens, notices);

    await expect(
      service.verify('  An@Example.COM ', 'correct horse'),
    ).resolves.toMatchObject({ user: { id: 'u-1' } });
    expect(findCredentials).toHaveBeenCalledWith('an@example.com');
  });

  it('answers null for a wrong password and for a disabled account', async () => {
    const passwordHash = await hasher.hash('correct horse');
    const active = new CredentialsService(
      repositoryWith({ user: user(), passwordHash }).repository,
      hasher,
      tokens,
      notices,
    );
    const disabled = new CredentialsService(
      repositoryWith({ user: user('disabled'), passwordHash }).repository,
      hasher,
      tokens,
      notices,
    );

    await expect(active.verify('an@example.com', 'wrong')).resolves.toBeNull();
    await expect(
      disabled.verify('an@example.com', 'correct horse'),
    ).resolves.toBeNull();
  });

  it('answers the account for a pending one: it signs in while it waits', async () => {
    const service = new CredentialsService(
      repositoryWith({
        user: user('pending'),
        passwordHash: await hasher.hash('correct horse'),
      }).repository,
      hasher,
      tokens,
      notices,
    );

    await expect(
      service.verify('an@example.com', 'correct horse'),
    ).resolves.toMatchObject({ user: { status: 'pending' } });
  });

  it('still checks a password for an unknown email, so it takes as long', async () => {
    const verify = vi.spyOn(hasher, 'verify');
    const service = new CredentialsService(
      repositoryWith(undefined).repository,
      hasher,
      tokens,
      notices,
    );

    await expect(service.verify('nobody@example.com', 'x')).resolves.toBeNull();
    expect(verify).toHaveBeenCalledWith('x', undefined);
    verify.mockRestore();
  });
});
