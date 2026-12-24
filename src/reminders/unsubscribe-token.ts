import { createHmac, timingSafeEqual } from 'node:crypto';

/** What the signature covers besides the account: a token for nothing else. */
const PURPOSE = 'genealogy:reminders:unsubscribe:v1';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const signatureOf = (secret: string, accountId: string): Buffer =>
  createHmac('sha256', secret).update(`${PURPOSE}:${accountId}`).digest();

/**
 * The token of a reminder's one-click unsubscribe link:
 * `<accountId>.<HMAC-SHA256, base64url>`. It does one thing, turn that
 * account's reminders off, and never expires: a link in an old mail must
 * still work. Rotating the secret breaks every link already sent.
 */
export const signUnsubscribeToken = (
  secret: string,
  accountId: string,
): string =>
  `${accountId}.${signatureOf(secret, accountId).toString('base64url')}`;

/**
 * The account a token was signed for, or undefined for anything else: a
 * malformed token, another secret's, or one with its account changed. The
 * signature is compared in constant time.
 */
export const verifyUnsubscribeToken = (
  secret: string,
  token: string,
): string | undefined => {
  const dot = token.indexOf('.');
  if (dot < 0) return undefined;
  const accountId = token.slice(0, dot);
  if (!UUID.test(accountId)) return undefined;
  const given = Buffer.from(token.slice(dot + 1), 'base64url');
  const expected = signatureOf(secret, accountId);
  if (given.length !== expected.length) return undefined;
  return timingSafeEqual(given, expected) ? accountId : undefined;
};
