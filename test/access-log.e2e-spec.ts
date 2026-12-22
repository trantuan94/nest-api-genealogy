import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * pino-http, as `AppModule` mounts it through `LoggingModule`: every route,
 * known or not, gets a request id of its own. What the lines contain is
 * `pino-options.spec.ts`'s.
 */
describe('Request logging (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it.each(['/', '/no-such-route', '/health/liveness'])(
    '%s answers with a request id of its own',
    async (path) => {
      const response = await request(app.getHttpServer())
        .get(path)
        .set('X-Request-Id', 'chosen-by-caller');

      expect(response.headers['x-request-id']).toMatch(UUID);
    },
  );
});
