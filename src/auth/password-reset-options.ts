import type { Env } from '../config/env.js';

export type PasswordResetEnv = Pick<
  Env,
  'MAIL_HOST' | 'MAIL_FROM' | 'PUBLIC_URL'
>;

/** The page a reset link opens (`PasswordResetPageController`). */
export const RESET_PAGE_PATH = 'reset-password';

/** How long a link works. */
export const RESET_LINK_TTL = '1h';

/** https, or this machine: over plain http, whoever reads the link has the account. */
const isPrivate = (url: string): boolean => {
  const { protocol, hostname } = new URL(url);
  return protocol === 'https:' || hostname === 'localhost';
};

/** What stands between this configuration and resetting a password by email. */
export const passwordResetProblems = (env: PasswordResetEnv): string[] => [
  ...(['MAIL_HOST', 'MAIL_FROM', 'PUBLIC_URL'] as const)
    .filter((key) => !env[key])
    .map((key) => `${key} is not set`),
  ...(env.PUBLIC_URL && !isPrivate(env.PUBLIC_URL)
    ? ['PUBLIC_URL is not https']
    : []),
];

/** Where a reset link points; undefined when resetting by email is off. */
export const passwordResetUrl = (env: PasswordResetEnv): string | undefined =>
  passwordResetProblems(env).length === 0
    ? `${env.PUBLIC_URL}/${RESET_PAGE_PATH}`
    : undefined;
