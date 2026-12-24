import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  JwtBearerProvider,
  type JwtClaims,
} from '@nestjs/authentication';
import { namesCurrentPassword } from './password-claim.js';
import type { User } from '../users/user.js';
import { UsersService } from '../users/users.service.js';
import { mayHoldSession } from '../users/users.table.js';

/**
 * `Authorization: Bearer <access token>`, verified with the module's
 * `accessToken` options. The token names the account (`sub`) and which of its
 * passwords it was issued under (`password-claim.ts`), so one from before a
 * password change is refused at once. Nothing more: the account, and with it its role and status, is loaded on every
 * request, so a role change or a disabled account applies at once. A
 * `pending` account is admitted, and turned away from most routes by
 * `PendingAccountGuard`.
 */
@Injectable()
export class JwtAuth extends JwtBearerProvider<User> {
  constructor(
    private readonly users: UsersService,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this, { order: 1 });
  }

  protected async validate(claims: JwtClaims): Promise<User | null> {
    if (!claims.sub) return null;
    const user = await this.users.findById(claims.sub);
    return user &&
      mayHoldSession(user.status) &&
      namesCurrentPassword(claims, user)
      ? user
      : null;
  }
}
