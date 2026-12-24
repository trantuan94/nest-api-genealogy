import { z } from 'zod';

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

/** At sign-up and on a change: never checked at sign-in, so older rules keep working. */
export const newPassword = z.string().min(PASSWORD_MIN).max(PASSWORD_MAX);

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

export const forgotPasswordSchema = z.strictObject({
  email: z.string().trim().min(1).max(254),
});
export type ForgotPassword = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z.strictObject({
  token: z.string().min(1).max(512),
  password: newPassword,
});
export type ResetPassword = z.infer<typeof resetPasswordSchema>;
