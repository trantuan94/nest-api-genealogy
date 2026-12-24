import type { AuthenticationModuleOptions } from '@nestjs/authentication';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import {
  type PasswordResetEnv,
  passwordResetEnvOf,
  passwordResetUrl,
  RESET_LINK_HOURS,
} from './password-reset-options.js';

export type AuthenticationEnv = Pick<
  Env,
  | 'JWT_SECRET'
  | 'JWT_ACCESS_TTL'
  | 'JWT_REFRESH_TTL'
  | 'JWT_REFRESH_ABSOLUTE_TTL'
  | 'JWT_ISSUER'
  | 'JWT_AUDIENCE'
> &
  PasswordResetEnv;

export const authenticationEnvOf = (
  config: ConfigService<Env, true>,
): AuthenticationEnv => ({
  JWT_SECRET: config.get('JWT_SECRET', { infer: true }),
  JWT_ACCESS_TTL: config.get('JWT_ACCESS_TTL', { infer: true }),
  JWT_REFRESH_TTL: config.get('JWT_REFRESH_TTL', { infer: true }),
  JWT_REFRESH_ABSOLUTE_TTL: config.get('JWT_REFRESH_ABSOLUTE_TTL', {
    infer: true,
  }),
  JWT_ISSUER: config.get('JWT_ISSUER', { infer: true }),
  JWT_AUDIENCE: config.get('JWT_AUDIENCE', { infer: true }),
  ...passwordResetEnvOf(config),
});

/**
 * Bearer tokens this service issues and verifies itself: HS256 with
 * `JWT_SECRET`, no JWKS. Refresh tokens rotate, are stored in PostgreSQL
 * (`DrizzleRefreshTokenStore`) and are revoked as a family when a spent one
 * comes back. No sessions, no cookies. Password reset links only where one can
 * be mailed (`PasswordResets`).
 */
export const authenticationOptionsFor = (
  env: AuthenticationEnv,
): AuthenticationModuleOptions => {
  const resetUrl = passwordResetUrl(env);
  return {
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
    ...(resetUrl
      ? { passwordReset: { url: resetUrl, ttl: `${RESET_LINK_HOURS}h` } }
      : {}),
  };
};
