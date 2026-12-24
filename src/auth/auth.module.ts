import { Module } from '@nestjs/common';
import { PeopleModule } from '../people/people.module.js';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './auth.controller.js';
import { CredentialsService } from './credentials.service.js';
import { DrizzleEmailTokenStore } from './email-token.store.js';
import { JwtAuth } from './jwt-auth.provider.js';
import { NoSessionStore } from './no-session.store.js';
import { PasswordResetPageController } from './password-reset-page.controller.js';
import { PasswordNotices } from './password-notices.service.js';
import { PasswordResets } from './password-resets.service.js';
import { DrizzleRefreshTokenStore } from './refresh-token.store.js';
import { TokenTheftLog } from './token-theft-log.js';

@Module({
  imports: [UsersModule, PeopleModule],
  controllers: [AuthController, PasswordResetPageController],
  providers: [
    CredentialsService,
    JwtAuth,
    DrizzleRefreshTokenStore,
    DrizzleEmailTokenStore,
    NoSessionStore,
    PasswordNotices,
    PasswordResets,
    TokenTheftLog,
  ],
})
export class AuthModule {}
