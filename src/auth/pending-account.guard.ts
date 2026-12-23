import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  Module,
} from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import type { User } from '../users/user.js';

/**
 * Opens a route to a `pending` account. Only what an account needs while it
 * waits for approval carries it: reading itself and changing its password.
 */
export const AllowPending = Reflector.createDecorator<true>({
  transform: () => true,
});

export const ACCOUNT_PENDING = 'ACCOUNT_PENDING';

/**
 * Turns a `pending` account away from every route not marked
 * `@AllowPending()`, with a 403 whose `errorCode` is `ACCOUNT_PENDING`, so a
 * client can tell "wait for approval" from "not allowed". A guest and an
 * approved account pass untouched; the policies decide for them.
 *
 * A global guard, so it covers routes added later without anyone
 * remembering to: deny-by-default, as `@nestjs/authorization` is.
 */
@Injectable()
export class PendingAccountGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    // `request.user`, set by the authentication guard, as the authorization
    // guard reads it: `AuthenticationContext` is entered only around the
    // handler, so a guard would find no user there.
    const { user } = context.switchToHttp().getRequest<{ user?: User }>();
    if (user?.status !== 'pending') return true;
    const allowed = this.reflector.getAllAndOverride(AllowPending, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (allowed) return true;
    throw new ForbiddenException({
      statusCode: 403,
      message: 'This account is awaiting approval',
      errorCode: ACCOUNT_PENDING,
    });
  }
}

/**
 * Imported AFTER `AuthenticationModule`, whose guard has set the user by
 * then, and BEFORE `AuthorizationModule`, so a pending account hears
 * `ACCOUNT_PENDING` rather than a policy's bare 403.
 */
@Module({ providers: [{ provide: APP_GUARD, useClass: PendingAccountGuard }] })
export class PendingAccountModule {}
