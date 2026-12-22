import { z } from 'zod';

/** At sign-up and on a change: never checked at sign-in, so older rules keep working. */
const newPassword = z.string().min(8).max(128);

export const signUpSchema = z.strictObject({
  email: z.string().trim().max(254).pipe(z.email()),
  password: newPassword,
  displayName: z.string().trim().min(1).max(100),
});
export type SignUp = z.infer<typeof signUpSchema>;

export const signInSchema = z.strictObject({
  email: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(1024),
});
export type SignIn = z.infer<typeof signInSchema>;

export const refreshTokenSchema = z.strictObject({
  refreshToken: z.string().min(1).max(512),
});
export type RefreshTokenBody = z.infer<typeof refreshTokenSchema>;

export const changePasswordSchema = z.strictObject({
  currentPassword: z.string().min(1).max(1024),
  newPassword,
});
export type ChangePassword = z.infer<typeof changePasswordSchema>;
