import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { setupOpenApi } from '../src/openapi/openapi.js';

const appWith = async (env: Parameters<typeof setupOpenApi>[1]) => {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>();
  setupOpenApi(app, env);
  await app.init();
  return app;
};

describe('OpenAPI docs (e2e)', () => {
  describe('outside production', () => {
    let app: INestApplication<App>;

    beforeAll(async () => {
      app = await appWith({ NODE_ENV: 'development' });
    });

    afterAll(async () => {
      await app.close();
    });

    it('serves Swagger UI at /docs', async () => {
      await request(app.getHttpServer())
        .get('/docs')
        .expect(200)
        .expect('Content-Type', /text\/html/);
    });

    it('serves the document at /docs-json, every route in it', async () => {
      const { body } = await request(app.getHttpServer())
        .get('/docs-json')
        .expect(200);

      expect(body).toMatchObject({
        openapi: '3.0.0',
        info: { title: 'Genealogy API', version: '0.0.1' },
      });
      expect(Object.keys(body.paths)).toEqual(
        expect.arrayContaining(['/health/liveness', '/health/readiness']),
      );
      // @HealthCheck() documents both answers, as terminus declares them.
      expect(body.paths['/health/readiness'].get).toMatchObject({
        tags: ['health'],
        responses: { 200: expect.any(Object), 503: expect.any(Object) },
      });
    });

    it('documents both answers of an import, made or tried', async () => {
      const { body } = await request(app.getHttpServer()).get('/docs-json');
      expect(body.paths['/imports'].post.responses).toMatchObject({
        200: { description: expect.stringContaining('dry run') },
        201: { description: expect.any(String) },
      });
    });

    it('serves it as YAML at /docs-yaml', async () => {
      const { text } = await request(app.getHttpServer())
        .get('/docs-yaml')
        .expect(200);
      expect(text).toContain('openapi: 3.0.0');
    });
  });

  it('serves nothing in production unless OPENAPI_ENABLED says so', async () => {
    const app = await appWith({ NODE_ENV: 'production' });
    try {
      for (const path of ['/docs', '/docs-json', '/docs-yaml']) {
        await request(app.getHttpServer()).get(path).expect(404);
      }
    } finally {
      await app.close();
    }
  });
});
