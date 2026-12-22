import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { setupOpenApi } from '../src/openapi/openapi.js';
import {
  CORS_PREFLIGHT_MAX_AGE_S,
  setupSecurity,
} from '../src/security/security.js';

const FRONTEND = 'https://app.example.com';
const ELSEWHERE = 'https://evil.example.net';

const appWith = async (env: Parameters<typeof setupSecurity>[1]) => {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>();
  setupSecurity(app, env);
  setupOpenApi(app, { NODE_ENV: 'development' });
  await app.init();
  return app;
};

describe('Security (e2e)', () => {
  describe('with a frontend in CORS_ORIGINS', () => {
    let app: INestApplication<App>;

    beforeAll(async () => {
      app = await appWith({ NODE_ENV: 'production', CORS_ORIGINS: [FRONTEND] });
    });

    afterAll(async () => {
      await app.close();
    });

    describe('security headers', () => {
      it("sends helmet's defaults, and no X-Powered-By", async () => {
        const res = await request(app.getHttpServer()).get('/').expect(200);

        expect(res.headers).toMatchObject({
          'content-security-policy':
            expect.stringContaining("default-src 'self'"),
          'strict-transport-security': 'max-age=31536000; includeSubDomains',
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'SAMEORIGIN',
          'referrer-policy': 'no-referrer',
          'cross-origin-opener-policy': 'same-origin',
          'cross-origin-resource-policy': 'same-origin',
        });
        expect(res.headers['content-security-policy']).toContain(
          'upgrade-insecure-requests',
        );
        expect(res.headers['x-powered-by']).toBeUndefined();
      });

      it('sends them on a 404 too', async () => {
        const res = await request(app.getHttpServer())
          .get('/no-such-route')
          .expect(404);
        expect(res.headers['x-content-type-options']).toBe('nosniff');
        expect(res.headers['content-security-policy']).toBeDefined();
      });

      it('serves Swagger UI under them', async () => {
        const res = await request(app.getHttpServer())
          .get('/docs')
          .expect(200)
          .expect('Content-Type', /text\/html/);
        expect(res.headers['content-security-policy']).toBeDefined();
      });
    });

    describe('CSRF', () => {
      // Every request below POSTs to a route that does not exist: the check
      // runs before routing, so a refusal is a 403 and a pass is the 404.
      const post = () => request(app.getHttpServer()).post('/no-such-route');

      it('refuses a write a browser marks cross-site', async () => {
        await post()
          .set('Sec-Fetch-Site', 'cross-site')
          .set('Origin', ELSEWHERE)
          .expect(403);
      });

      it('refuses a same-site write from another origin', async () => {
        await post().set('Sec-Fetch-Site', 'same-site').expect(403);
      });

      it('refuses, by Origin alone, an older browser writing from elsewhere', async () => {
        await post().set('Origin', ELSEWHERE).expect(403);
      });

      it('lets a same-origin write through', async () => {
        await post().set('Sec-Fetch-Site', 'same-origin').expect(404);
        await post()
          .set('Host', 'api.example.com')
          .set('Origin', 'http://api.example.com')
          .expect(404);
      });

      it('lets a trusted frontend write', async () => {
        await post()
          .set('Sec-Fetch-Site', 'cross-site')
          .set('Origin', FRONTEND)
          .expect(404);
      });

      it('lets a caller that is not a browser write', async () => {
        await post().expect(404);
      });

      it('never refuses a read', async () => {
        await request(app.getHttpServer())
          .get('/')
          .set('Sec-Fetch-Site', 'cross-site')
          .set('Origin', ELSEWHERE)
          .expect(200);
      });
    });

    describe('CORS', () => {
      it('answers a preflight from the frontend', async () => {
        const res = await request(app.getHttpServer())
          .options('/auth/sign-in')
          .set('Origin', FRONTEND)
          .set('Access-Control-Request-Method', 'POST')
          .set('Access-Control-Request-Headers', 'content-type,authorization')
          .expect(204);

        expect(res.headers).toMatchObject({
          'access-control-allow-origin': FRONTEND,
          'access-control-allow-methods': expect.stringContaining('POST'),
          'access-control-max-age': String(CORS_PREFLIGHT_MAX_AGE_S),
        });
        expect(res.headers['access-control-allow-credentials']).toBeUndefined();
      });

      it('lets the frontend read a response and its Retry-After', async () => {
        const res = await request(app.getHttpServer())
          .get('/')
          .set('Origin', FRONTEND)
          .expect(200);
        expect(res.headers['access-control-allow-origin']).toBe(FRONTEND);
        expect(res.headers['access-control-expose-headers']).toBe(
          'Retry-After',
        );
      });

      it('allows no other origin', async () => {
        const res = await request(app.getHttpServer())
          .get('/')
          .set('Origin', ELSEWHERE)
          .expect(200);
        expect(res.headers['access-control-allow-origin']).toBeUndefined();
      });
    });
  });

  describe('without CORS_ORIGINS, outside production', () => {
    let app: INestApplication<App>;

    beforeAll(async () => {
      app = await appWith({ NODE_ENV: 'development' });
    });

    afterAll(async () => {
      await app.close();
    });

    it('sends no CORS header, never `*`', async () => {
      const res = await request(app.getHttpServer())
        .get('/')
        .set('Origin', FRONTEND)
        .expect(200);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('trusts no cross-origin frontend', async () => {
      await request(app.getHttpServer())
        .post('/no-such-route')
        .set('Sec-Fetch-Site', 'cross-site')
        .set('Origin', FRONTEND)
        .expect(403);
    });

    it('leaves upgrade-insecure-requests out, so Swagger UI loads over http', async () => {
      const res = await request(app.getHttpServer()).get('/docs').expect(200);
      const csp = res.headers['content-security-policy'];
      expect(csp).toContain("default-src 'self'");
      expect(csp).not.toContain('upgrade-insecure-requests');
    });
  });
});
