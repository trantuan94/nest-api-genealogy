import type { AuthenticationModuleOptions } from '@nestjs/authentication';
import type { Env } from '../config/env.js';

export type AuthenticationEnv = Pick<
  Env,
  | 'JWT_SECRET'
  | 'JWT_ACCESS_TTL'
  | 'JWT_REFRESH_TTL'
  | 'JWT_REFRESH_ABSOLUTE_TTL'
  | 'JWT_ISSUER'
  | 'JWT_AUDIENCE'
>;

/**
 * Bearer tokens this service issues and verifies itself: HS256 with
 * `JWT_SECRET`, no JWKS. Refresh tokens rotate, are stored in PostgreSQL
 * (`DrizzleRefreshTokenStore`) and are revoked as a family when a spent one
 * comes back. No sessions, no cookies.
 */
export const authenticationOptionsFor = (
  env: AuthenticationEnv,
): AuthenticationModuleOptions => ({
  accessToken: {
    key: env.JWT_SECRET,
    ttl: env.JWT_ACCESS_TTL,
    ...(env.JWT_ISSUER ? { issuer: env.JWT_ISSUER } : {}),
    ...(env.JWT_AUDIENCE ? { audience: env.JWT_AUDIENCE } : {}),
  },
  refreshToken: {
    ttl: env.JWT_REFRESH_TTL,
    absoluteTtl: env.JWT_REFRESH_ABSOLUTE_TTL,
  },
});
