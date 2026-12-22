import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';

/** The access log, as `AppModule` wires it: every route, known or not. */
describe('Access log (e2e)', () => {
  let app: INestApplication<App>;
  let log: ReturnType<typeof vi.spyOn>;
  let warn: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
  });

  beforeEach(() => {
    log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  const accessLines = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.filter(
      (call) =>
        typeof call[1] === 'object' &&
        call[1] !== null &&
        'durationMs' in (call[1] as object),
    );

  it('logs a request once it is answered', async () => {
    await request(app.getHttpServer()).get('/?q=private').expect(200);

    expect(accessLines(log)).toEqual([
      [
        'GET / 200',
        {
          method: 'GET',
          path: '/',
          status: 200,
          durationMs: expect.any(Number),
        },
      ],
    ]);
  });

  it('logs an unknown route as a 404 warning', async () => {
    await request(app.getHttpServer()).get('/no-such-route').expect(404);

    expect(accessLines(warn)).toEqual([
      ['GET /no-such-route 404', expect.objectContaining({ status: 404 })],
    ]);
  });

  it('leaves the health probes out', async () => {
    await request(app.getHttpServer()).get('/health/liveness').expect(200);

    expect(accessLines(log)).toEqual([]);
  });
});
