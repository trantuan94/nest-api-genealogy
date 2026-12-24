import { Logger } from '@nestjs/common';
import { LogMailTransport, SmtpTransport } from '@nestjs/mail';
import { createServer, type Server } from 'node:net';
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
    await expect(new SmtpCheck(transport).check()).resolves.toBeUndefined();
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
    await new SmtpCheck(new LogMailTransport()).check();
    expect(warn).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });
});
