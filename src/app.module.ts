import { AuthenticationModule } from '@nestjs/authentication';
import { AuthorizationModule } from '@nestjs/authorization';
import { CacheModule } from '@nestjs/cache-manager';
import { Module, StandardSchemaValidationPipe } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_PIPE } from '@nestjs/core';
import { MailModule } from '@nestjs/mail';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { authenticationOptionsFor } from './auth/authentication-options.js';
import { AuthModule } from './auth/auth.module.js';
import { cacheOptionsFor } from './cache/cache-options.js';
import { type Env, envSchema } from './config/env.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { LoggingModule } from './logging/logging.module.js';
import { mailOptionsFor } from './mail/mail-options.js';
import { PendingAccountModule } from './auth/pending-account.guard.js';
import { PeopleModule } from './people/people.module.js';
import { RemindersModule } from './reminders/reminders.module.js';
import { ThrottlingModule } from './throttling/throttling.module.js';
import { UsersModule } from './users/users.module.js';

@Module({
  imports: [
    // `.env` (never committed) then the environment, validated by `envSchema`.
    ConfigModule.forRoot({ isGlobal: true, validationSchema: envSchema }),
    DatabaseModule,
    // `CACHE_MANAGER` in every module, over Redis (`src/cache/cache-options.ts`).
    CacheModule.registerAsync({
      isGlobal: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        cacheOptionsFor({
          REDIS_URL: config.get('REDIS_URL', { infer: true }),
          CACHE_NAMESPACE: config.get('CACHE_NAMESPACE', { infer: true }),
          CACHE_TTL_MS: config.get('CACHE_TTL_MS', { infer: true }),
          CACHE_OPERATION_TIMEOUT_MS: config.get('CACHE_OPERATION_TIMEOUT_MS', {
            infer: true,
          }),
        }),
    }),
    HealthModule,
    LoggingModule,
    // `Mailer` in every module: SMTP when `MAIL_HOST` is set, else a transport
    // that only logs (`src/mail/mail-options.ts`).
    MailModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        mailOptionsFor({
          MAIL_HOST: config.get('MAIL_HOST', { infer: true }),
          MAIL_PORT: config.get('MAIL_PORT', { infer: true }),
          MAIL_USER: config.get('MAIL_USER', { infer: true }),
          MAIL_PASSWORD: config.get('MAIL_PASSWORD', { infer: true }),
          MAIL_FROM: config.get('MAIL_FROM', { infer: true }),
        }),
    }),
    // Every route needs a signed-in user unless it is `@Public()`
    // (`src/auth/`). BEFORE AuthorizationModule: its guard sets the user that
    // authorization reads, and the app refuses to start the other way round.
    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        authenticationOptionsFor({
          JWT_SECRET: config.get('JWT_SECRET', { infer: true }),
          JWT_ACCESS_TTL: config.get('JWT_ACCESS_TTL', { infer: true }),
          JWT_REFRESH_TTL: config.get('JWT_REFRESH_TTL', { infer: true }),
          JWT_REFRESH_ABSOLUTE_TTL: config.get('JWT_REFRESH_ABSOLUTE_TTL', {
            infer: true,
          }),
          JWT_ISSUER: config.get('JWT_ISSUER', { infer: true }),
          JWT_AUDIENCE: config.get('JWT_AUDIENCE', { infer: true }),
        }),
    }),
    // Rate limits, between the two: a per-user limit reads the user.
    ThrottlingModule,
    // A `pending` account: 403 `ACCOUNT_PENDING` unless `@AllowPending()`.
    PendingAccountModule,
    // Denies every handler that declares no `@Can()`, `@Can.Anyone()` or
    // `@Public()`.
    AuthorizationModule.forRoot(),
    AuthModule,
    UsersModule,
    PeopleModule,
    RemindersModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    // Validates every parameter that declares a `schema` (zod).
    { provide: APP_PIPE, useClass: StandardSchemaValidationPipe },
  ],
})
export class AppModule {}
