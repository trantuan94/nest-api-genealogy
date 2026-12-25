import type { ExecutionContext } from '@nestjs/common';
import { StrictThrottle, THROTTLERS } from './throttles.js';

/** A handler decorated as a route would be, and a context naming it. */
const contextFor = (decorate: MethodDecorator): ExecutionContext => {
  class Routes {
    handler() {}
  }
  const descriptor = Object.getOwnPropertyDescriptor(
    Routes.prototype,
    'handler',
  )!;
  decorate(Routes.prototype, 'handler', descriptor);
  return { getHandler: () => descriptor.value as () => void } as never;
};

const account = THROTTLERS.find((t) => t.name === 'account')!;
const trackerOf = (
  context: ExecutionContext,
  req: { ip?: string; body?: unknown; user?: { id: string } },
) => Promise.resolve(account.getTracker!(req, context));

describe('the account throttler', () => {
  const signIn = contextFor(StrictThrottle({ perAccount: 'email' }));

  it('counts one IPv6 /64 as one address, so rotating within it gains nothing', async () => {
    const body = { email: 'An@Example.com' };
    const a = await trackerOf(signIn, { ip: '2001:db8::1', body });
    const b = await trackerOf(signIn, { ip: '2001:db8::ffff:2', body });
    const elsewhere = await trackerOf(signIn, { ip: '2001:db8:0:1::1', body });

    expect(a).toBe(b);
    expect(elsewhere).not.toBe(a);
  });

  it('counts an IPv4-mapped address as the IPv4, and the email normalized', async () => {
    expect(
      await trackerOf(signIn, {
        ip: '::ffff:203.0.113.9',
        body: { email: ' AN@example.com ' },
      }),
    ).toBe(
      await trackerOf(signIn, {
        ip: '203.0.113.9',
        body: { email: 'an@example.com' },
      }),
    );
  });

  it('counts the signed-in user where the route says so, whatever the address', async () => {
    const changePassword = contextFor(StrictThrottle({ perAccount: 'user' }));
    expect(
      await trackerOf(changePassword, {
        ip: '2001:db8::1',
        user: { id: 'u-1' },
      }),
    ).toBe('user:u-1');
  });

  it('skips a route without a per-account limit', async () => {
    expect(await account.skipIf!(contextFor(StrictThrottle()))).toBe(true);
    expect(await account.skipIf!(signIn)).toBe(false);
  });
});
