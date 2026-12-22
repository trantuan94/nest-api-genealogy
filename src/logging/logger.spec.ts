import { loggerFor, loggerOptionsFor } from './logger.js';

describe('loggerOptionsFor', () => {
  it('writes JSON from `log` up in production', () => {
    expect(loggerOptionsFor({ NODE_ENV: 'production' })).toMatchObject({
      json: true,
      logLevels: ['log', 'warn', 'error', 'fatal'],
    });
  });

  it('writes text from `debug` up elsewhere', () => {
    const options = loggerOptionsFor({ NODE_ENV: 'development' });
    expect(options.json).toBe(false);
    expect(options.logLevels).toEqual(
      expect.arrayContaining(['debug', 'log', 'warn', 'error', 'fatal']),
    );
    expect(options.logLevels).not.toContain('verbose');
  });

  it('takes LOG_LEVEL and LOG_FORMAT over the environment’s defaults', () => {
    expect(
      loggerOptionsFor({
        NODE_ENV: 'production',
        LOG_LEVEL: 'warn',
        LOG_FORMAT: 'text',
      }),
    ).toMatchObject({ json: false, logLevels: ['warn', 'error', 'fatal'] });
  });
});

describe('loggerFor', () => {
  const linesOf = (write: { mock: { calls: unknown[][] } }) =>
    write.mock.calls.map((call) => JSON.parse(String(call[0])) as unknown);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('masks credentials in params at any depth, whatever their case', () => {
    const write = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const logger = loggerFor({ NODE_ENV: 'production' });

    logger.log(
      'Signed in',
      {
        userId: 'u1',
        Password: 'hunter2',
        headers: { authorization: 'Bearer x' },
      },
      'Auth',
    );

    expect(linesOf(write)).toEqual([
      expect.objectContaining({
        level: 'log',
        message: 'Signed in',
        context: 'Auth',
        params: {
          userId: 'u1',
          Password: '[REDACTED]',
          headers: { authorization: '[REDACTED]' },
        },
      }),
    ]);
  });

  it('writes nothing below its level', () => {
    const write = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const logger = loggerFor({ NODE_ENV: 'production' });

    logger.debug('noise');

    expect(write).not.toHaveBeenCalled();
  });
});
