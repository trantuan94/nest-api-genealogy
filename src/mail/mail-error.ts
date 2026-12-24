import { MailTimeoutError } from '@nestjs/mail';

/**
 * Whether the server may have the mail though the send failed: it was handed
 * over and no answer came in time. Sent again, it could arrive once for every
 * try.
 */
export const mayHaveGone = (error: unknown): boolean =>
  error instanceof MailTimeoutError && error.phase === 'data';

/**
 * Why a mail failed, for the log. An SMTP server's refusal can quote the
 * address it refused, in any case, or a link of the mail, whose token is a
 * credential: neither is let through.
 */
export const mailFailureOf = (error: unknown, email: string): string =>
  (error instanceof Error ? error.message : String(error))
    .replace(
      new RegExp(email.replace(/[^\w@]/g, String.raw`\$&`), 'gi'),
      '[recipient]',
    )
    .replace(/token=\S+/gi, 'token=[token]');
