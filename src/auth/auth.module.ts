import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './auth.controller.js';
import { CredentialsService } from './credentials.service.js';
import { JwtAuth } from './jwt-auth.provider.js';
import { DrizzleRefreshTokenStore } from './refresh-token.store.js';
import { TokenTheftLog } from './token-theft-log.js';

@Module({
  imports: [UsersModule],
  controllers: [AuthController],
  providers: [
    CredentialsService,
    JwtAuth,
    DrizzleRefreshTokenStore,
    TokenTheftLog,
  ],
})
export class AuthModule {}
