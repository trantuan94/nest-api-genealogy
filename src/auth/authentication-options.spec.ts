import { authenticationOptionsFor } from './authentication-options.js';

const env = {
  JWT_SECRET: 's'.repeat(32),
  JWT_ACCESS_TTL: '15m',
  JWT_REFRESH_TTL: '30d',
  JWT_REFRESH_ABSOLUTE_TTL: '90d',
} as const;

describe('authenticationOptionsFor', () => {
  it('signs with the configured secret as it is, and rotates stored refresh tokens', () => {
    expect(authenticationOptionsFor(env)).toEqual({
      accessToken: { key: env.JWT_SECRET, ttl: '15m' },
      refreshToken: { ttl: '30d', absoluteTtl: '90d' },
    });
  });

  it('checks issuer and audience only when set', () => {
    expect(
      authenticationOptionsFor({
        ...env,
        JWT_ISSUER: 'genealogy',
        JWT_AUDIENCE: 'genealogy-web',
      }).accessToken,
    ).toMatchObject({ issuer: 'genealogy', audience: 'genealogy-web' });
  });
});
