import type { JwtClaims } from '@nestjs/authentication';
import type { User } from '../users/user.js';

type PasswordAge = Pick<User, 'passwordChangedAt'>;

const CLAIM = 'pwd_at';

/**
 * Which password a token was issued under, as the instant it was set; no
 * claim for one never changed. Compared for equality rather than against
 * `iat`, which counts whole seconds: a token from the second of the change
 * could be from either side of it.
 */
export const passwordClaim = ({
  passwordChangedAt,
}: PasswordAge): Record<string, number> =>
  passwordChangedAt ? { [CLAIM]: passwordChangedAt.getTime() } : {};

export const namesCurrentPassword = (
  claims: JwtClaims,
  user: PasswordAge,
): boolean => claims[CLAIM] === passwordClaim(user)[CLAIM];
