import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { AuthenticationEvents } from '@nestjs/authentication';
import { filter, type Subscription } from 'rxjs';

/**
 * A spent refresh token came back: two parties held it, and its sign-in was
 * ended. Logged as a warning, the one signal of a stolen token.
 */
@Injectable()
export class TokenTheftLog implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TokenTheftLog.name);
  private subscription?: Subscription;

  constructor(private readonly events: AuthenticationEvents) {}

  onModuleInit(): void {
    this.subscription = this.events.events$
      .pipe(filter((event) => event.type === 'refresh-token-reused'))
      .subscribe((event) => {
        this.logger.warn(
          { userId: event.userId, tokenFamilyId: event.tokenFamilyId },
          'A spent refresh token was reused; its sign-in was ended',
        );
      });
  }

  onModuleDestroy(): void {
    this.subscription?.unsubscribe();
  }
}
