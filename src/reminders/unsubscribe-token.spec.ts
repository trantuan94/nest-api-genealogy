import { createHmac } from 'node:crypto';
import {
  signUnsubscribeToken,
  verifyUnsubscribeToken,
} from './unsubscribe-token.js';

describe('unsubscribe tokens', () => {
  const secret = 's'.repeat(32);
  const accountId = '0194d3a0-7c1e-7cc0-8f00-000000000001';
  const other = '0194d3a0-7c1e-7cc0-8f00-000000000002';

  it('names the account it was signed for', () => {
    const token = signUnsubscribeToken(secret, accountId);
    expect(token.startsWith(`${accountId}.`)).toBe(true);
    expect(verifyUnsubscribeToken(secret, token)).toBe(accountId);
  });

  it('keeps its format, so a link in an old mail still works', () => {
    const signature = createHmac('sha256', secret)
      .update(`genealogy:reminders:unsubscribe:v1:${accountId}`)
      .digest('base64url');
    expect(signUnsubscribeToken(secret, accountId)).toBe(
      `${accountId}.${signature}`,
    );
  });

  it('refuses another secret, another account, and anything malformed', () => {
    const token = signUnsubscribeToken(secret, accountId);
    const signature = token.slice(token.indexOf('.') + 1);
    for (const given of [
      signUnsubscribeToken('t'.repeat(32), accountId),
      `${other}.${signature}`,
      `${accountId}.${signature.slice(0, -2)}`,
      `${accountId}.`,
      accountId,
      signUnsubscribeToken(secret, 'not-a-uuid'),
      '',
    ]) {
      expect(verifyUnsubscribeToken(secret, given)).toBeUndefined();
    }
  });
});
