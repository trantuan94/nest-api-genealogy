import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  LogMailTransport,
  type MailTransport,
  SmtpTransport,
} from '@nestjs/mail';
import { createServer, type Server } from 'node:net';
import type { Env } from '../config/env.js';
import { mailOptionsFor } from './mail-options.js';
import { SmtpCheck } from './smtp-check.js';

describe('mailOptionsFor', () => {
  it('uses SMTP when MAIL_HOST is set, with the sender', () => {
    const options = mailOptionsFor({
      MAIL_HOST: 'smtp.example.com',
      MAIL_PORT: 465,
      MAIL_USER: 'giapha',
      MAIL_PASSWORD: 'app-password',
      MAIL_FROM: 'Gia phả <giapha@example.com>',
    });
    expect(options.transport).toBeInstanceOf(SmtpTransport);
    expect(options.from).toBe('Gia phả <giapha@example.com>');
  });

  it('only logs mail without MAIL_HOST, so the app starts with no mail server', () => {
    expect(mailOptionsFor({}).transport).toBeInstanceOf(LogMailTransport);
  });
});

describe('SmtpCheck', () => {
  let server: Server | undefined;
  const check = (transport: MailTransport, env: Partial<Env> = {}) =>
    new SmtpCheck(transport, new ConfigService<Env, true>(env)).check();
  const smtp = () => new SmtpTransport({ host: 'smtp.example.com' });

  afterEach(async () => {
    vi.restoreAllMocks();
    await new Promise<void>((resolve) =>
      server ? server.close(() => resolve()) : resolve(),
    );
    server = undefined;
  });

  /** A port that accepts a connection and closes it at once: no SMTP greeting. */
  const silentServer = async (): Promise<number> => {
    server = createServer((socket) => socket.destroy());
    await new Promise<void>((resolve) =>
      server!.listen(0, '127.0.0.1', resolve),
    );
    const address = server.address();
    return typeof address === 'object' && address ? address.port : 0;
  };

  it('warns, without failing, when the SMTP server cannot be used', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const port = await silentServer();
    const transport = new SmtpTransport({
      host: '127.0.0.1',
      port,
      startTls: 'never',
    });
    await expect(check(transport)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.anything() }),
      expect.stringContaining('no mail will be delivered'),
    );
  });

  it('checks nothing when mail is only logged', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    await check(new LogMailTransport());
    expect(warn).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it.each([
    [{ MAIL_USER: 'giapha' }, 'accepted the connection and the login'],
    [{}, 'no login is configured'],
  ])('says whether a login was checked (%o)', async (env, message) => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    const transport = smtp();
    vi.spyOn(transport, 'verify').mockResolvedValue(undefined);
    await check(transport, { MAIL_FROM: 'giapha@example.com', ...env });
    expect(log).toHaveBeenCalledWith(expect.stringContaining(message));
  });

  it('warns when SMTP is set without MAIL_FROM, and only then', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    const transport = smtp();
    vi.spyOn(transport, 'verify').mockResolvedValue(undefined);
    await check(transport, { MAIL_FROM: 'giapha@example.com' });
    expect(warn).not.toHaveBeenCalled();
    await check(transport);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('MAIL_FROM'));
  });
});
