import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import type { Env } from './config/env.js';
import { setupOpenApi } from './openapi/openapi.js';
import { setupSecurity } from './security/security.js';

async function bootstrap() {
  // Lines written before pino is installed are held, then written through
  // it: the boot's lines come out as pino's too.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
  });
  app.useLogger(app.get(Logger));
  // On SIGTERM/SIGINT, close the application: `@nestjs/drizzle` ends the pg pool.
  app.enableShutdownHooks();
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  const trustProxy = config.get('TRUST_PROXY', { infer: true });
  if (trustProxy !== undefined) app.set('trust proxy', trustProxy);
  setupSecurity(app, {
    NODE_ENV: config.get('NODE_ENV', { infer: true }),
    CORS_ORIGINS: config.get('CORS_ORIGINS', { infer: true }),
  });
  setupOpenApi(app, {
    NODE_ENV: config.get('NODE_ENV', { infer: true }),
    OPENAPI_ENABLED: config.get('OPENAPI_ENABLED', { infer: true }),
  });
  await app.listen(config.get('PORT', { infer: true }));
}
await bootstrap();
