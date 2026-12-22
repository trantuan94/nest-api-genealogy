import { Logger } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AccessLogMiddleware } from './access-log.middleware.js';

class FakeResponse extends EventEmitter {
  statusCode = 200;
  writableFinished = false;
  finish(status: number) {
    this.statusCode = status;
    this.writableFinished = true;
    this.emit('finish');
    this.emit('close');
  }
}

const request = (url: string, method = 'GET') =>
  ({ method, url, originalUrl: url }) as IncomingMessage & {
    originalUrl: string;
  };

describe('AccessLogMiddleware', () => {
  let log: ReturnType<typeof vi.spyOn>;
  let warn: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const serve = (url: string, status: number, method?: string) => {
    const res = new FakeResponse();
    const next = vi.fn();
    new AccessLogMiddleware().use(
      request(url, method),
      res as unknown as ServerResponse,
      next,
    );
    expect(next).toHaveBeenCalledOnce();
    res.finish(status);
  };

  it('logs one line per request, the path without its query string', () => {
    serve('/people?email=a@b.c', 200);

    expect(log).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith('GET /people 200', {
      method: 'GET',
      path: '/people',
      status: 200,
      durationMs: expect.any(Number),
    });
  });

  it('logs a 4xx as a warning and a 5xx as an error', () => {
    serve('/people/x', 404);
    serve('/people', 500, 'POST');

    expect(warn).toHaveBeenCalledWith('GET /people/x 404', expect.any(Object));
    expect(error).toHaveBeenCalledWith(
      'POST /people 500',
      expect.objectContaining({ status: 500 }),
    );
    expect(log).not.toHaveBeenCalled();
  });

  it('logs a request the client abandoned, without a status', () => {
    const res = new FakeResponse();
    new AccessLogMiddleware().use(
      request('/slow'),
      res as unknown as ServerResponse,
      () => {},
    );
    res.emit('close');

    expect(log).toHaveBeenCalledWith(
      'GET /slow aborted',
      expect.objectContaining({ status: null }),
    );
  });

  it('does not log the health probes', () => {
    serve('/health/readiness', 200);
    serve('/health/liveness', 503);

    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });
});
