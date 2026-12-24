import {
  passwordResetProblems,
  passwordResetUrl,
} from './password-reset-options.js';

describe('passwordResetUrl', () => {
  const env = {
    MAIL_HOST: 'smtp.example.com',
    MAIL_FROM: 'giapha@example.com',
    PUBLIC_URL: 'https://giapha.example',
  };

  it('points at the page, over https or on this machine', () => {
    expect(passwordResetUrl(env)).toBe('https://giapha.example/reset-password');
    expect(
      passwordResetUrl({ ...env, PUBLIC_URL: 'http://localhost:3000' }),
    ).toBe('http://localhost:3000/reset-password');
  });

  it.each(['http://giapha.example', 'http://localhost.evil.example'])(
    'is off over plain http: %s',
    (PUBLIC_URL) => {
      expect(passwordResetUrl({ ...env, PUBLIC_URL })).toBeUndefined();
      expect(passwordResetProblems({ ...env, PUBLIC_URL })).toEqual([
        'PUBLIC_URL is not https',
      ]);
    },
  );

  it.each(['MAIL_HOST', 'MAIL_FROM', 'PUBLIC_URL'] as const)(
    'is off without %s, and says so',
    (key) => {
      const without = { ...env, [key]: undefined };
      expect(passwordResetUrl(without)).toBeUndefined();
      expect(passwordResetProblems(without)).toEqual([`${key} is not set`]);
    },
  );
});
