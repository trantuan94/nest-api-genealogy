import { type INestApplication, Logger } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import {
  InMemoryMailTransport,
  MailTimeoutError,
  MailTransport,
} from '@nestjs/mail';
import { Test, type TestingModule } from '@nestjs/testing';
import { createClient } from '@redis/client';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Database } from '../src/database/database.js';
import {
  PasswordCommand,
  PasswordCommandModule,
} from '../src/auth/password-command.js';
import { CredentialsService } from '../src/auth/credentials.service.js';
import {
  MAX_RESET_MAILS,
  MAX_RESET_MAILS_IN_ALL,
} from '../src/auth/password-resets.service.js';

/**
 * Resetting a password by email on a real PostgreSQL, its mail kept in
 * memory: who gets a link, what it does, and what it ends.
 */
describe('Password reset (integration)', () => {
  let app: INestApplication<App>;
  let db: Database;
  const mailbox = new InMemoryMailTransport();
  const EMAIL = 'an@example.com';
  const OLD = 'correct horse battery';
  const NEW = 'staple correct horse';

  beforeAll(async () => {
    const migrator = drizzle({ connection: process.env.DATABASE_URL! });
    try {
      await migrate(migrator, { migrationsFolder: './drizzle' });
    } finally {
      await migrator.$client.end();
    }
    // The feature is off without a mail server; the configuration is read
    // when the module is imported.
    vi.stubEnv('MAIL_HOST', 'smtp.test');
    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .overrideProvider(MailTransport)
      .useValue(mailbox)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Database>(getDrizzleToken());
  });

  const clearRateLimits = async () => {
    const redis = await createClient({ url: process.env.REDIS_URL }).connect();
    try {
      const keys = await redis.keys(
        `${process.env.CACHE_NAMESPACE}:throttle:*`,
      );
      if (keys.length > 0) await redis.del(keys);
    } finally {
      redis.destroy();
    }
  };

  beforeEach(async () => {
    mailbox.clear();
    await db.execute(
      sql`truncate app.users, app.refresh_tokens, app.email_tokens cascade`,
    );
    await clearRateLimits();
    await http()
      .post('/auth/sign-up')
      .send({ email: EMAIL, password: OLD, displayName: 'An' })
      .expect(201);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });

  const http = () => request(app.getHttpServer());

  const signIn = (password: string) =>
    http().post('/auth/sign-in').send({ email: EMAIL, password });

  const tokensOf = async (password: string) =>
    (await signIn(password).expect(200)).body as {
      accessToken: string;
      refreshToken: string;
    };

  const me = (accessToken: string) =>
    http().get('/auth/me').set('Authorization', `Bearer ${accessToken}`);

  const ask = (email = EMAIL) =>
    http().post('/auth/forgot-password').send({ email }).expect(202);

  const about = (subject: string) =>
    mailbox.mails.filter((mail) => mail.subject.startsWith(subject));
  const linkMails = () => about('Đặt lại mật khẩu');
  const notices = () => about('Mật khẩu Gia phả');

  const change = async (from: string, to: string) => {
    const { accessToken } = await tokensOf(from);
    await http()
      .patch('/auth/me/password')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ currentPassword: from, newPassword: to })
      .expect(204);
  };

  const settled = async (mails: number) => {
    await vi.waitFor(() => expect(linkMails()).toHaveLength(mails));
  };

  /** Asks, and answers the link that was mailed. */
  const link = async () => {
    const before = linkMails().length;
    await ask();
    await settled(before + 1);
    return linkMails().at(-1)!.link('/reset-password');
  };
  const tokenOf = (url: URL) => url.searchParams.get('token')!;

  const reset = (token: string, password = NEW) =>
    http().post('/auth/reset-password').send({ token, password });

  const setStatus = (status: string) =>
    db.execute(sql`update app.users set status = ${status}::app.user_status`);

  const liveTokens = async () =>
    (await db.execute<{ id: string }>(sql`select id from app.email_tokens`))
      .rows.length;

  /** Until the requests in flight, which outlive their answer, are done. */
  const quiet = () => new Promise((resolve) => setTimeout(resolve, 200));

  it('mails a link that sets a new password, once', async () => {
    const url = await link();
    expect(url.origin).toBe('https://giapha.example');
    expect(linkMails()[0]!.to[0]!.address).toBe(EMAIL);

    await reset(tokenOf(url)).expect(204);
    await signIn(OLD).expect(401);
    await signIn(NEW).expect(200);
    const again = await reset(tokenOf(url), 'yet another one').expect(400);
    expect(again.body).toMatchObject({ errorCode: 'RESET_LINK_INVALID' });
  });

  it('signs every device out, access tokens included', async () => {
    const before = await tokensOf(OLD);
    await me(before.accessToken).expect(200);
    await reset(tokenOf(await link())).expect(204);

    await me(before.accessToken).expect(401);
    await http()
      .post('/auth/refresh')
      .send({ refreshToken: before.refreshToken })
      .expect(401);
    // Within the same second as the reset, and still good after a refresh.
    const after = await tokensOf(NEW);
    await me(after.accessToken).expect(200);
    const refreshed = await http()
      .post('/auth/refresh')
      .send({ refreshToken: after.refreshToken })
      .expect(200);
    await me((refreshed.body as { accessToken: string }).accessToken).expect(
      200,
    );
  });

  it('refuses earlier access tokens after an ordinary change too', async () => {
    const { accessToken } = await tokensOf(OLD);
    await http()
      .patch('/auth/me/password')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ currentPassword: OLD, newPassword: NEW })
      .expect(204);
    await me(accessToken).expect(401);
    await me((await tokensOf(NEW)).accessToken).expect(200);
  });

  it('answers alike for an unknown and a disabled account, and mails neither', async () => {
    const known = await ask();
    await settled(1);
    const unknown = await ask('nobody@example.com');
    await setStatus('disabled');
    const disabled = await ask();
    await quiet();
    expect(linkMails()).toHaveLength(1);
    expect([unknown.body, disabled.body]).toEqual([known.body, known.body]);
  });

  it('refuses the link of an account disabled since', async () => {
    const url = await link();
    await setStatus('disabled');
    await reset(tokenOf(url)).expect(400);
  });

  it('resets a pending account, which stays pending', async () => {
    await setStatus('pending');
    await reset(tokenOf(await link())).expect(204);
    const { accessToken } = await tokensOf(NEW);
    const { body } = await me(accessToken).expect(200);
    expect(body).toMatchObject({ status: 'pending' });
  });

  it('refuses a link once expired, or once the password changed', async () => {
    const url = await link();
    await db.execute(
      sql`update app.email_tokens set expires_at = now() - interval '1 second'`,
    );
    await reset(tokenOf(url)).expect(400);

    const first = await link();
    const second = await link();
    await reset(tokenOf(first)).expect(204);
    await reset(tokenOf(second), 'yet another one').expect(400);
  });

  it('mails an account a few links an hour, all at once or one by one', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    await Promise.all(Array.from({ length: 8 }, () => ask()));
    await settled(MAX_RESET_MAILS);
    await quiet();
    await ask();
    await quiet();
    expect(linkMails()).toHaveLength(MAX_RESET_MAILS);
    expect(await liveTokens()).toBe(MAX_RESET_MAILS);
    // Those that went out all work.
    await reset(tokenOf(linkMails()[0]!.link('/reset-password'))).expect(204);
  });

  it('stops the mails to an account whose password keeps changing', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const changes = MAX_RESET_MAILS_IN_ALL / MAX_RESET_MAILS + 1;
    for (let change = 0; change < changes; change++) {
      await Promise.all(Array.from({ length: MAX_RESET_MAILS }, () => ask()));
      await quiet();
      const { accessToken } = await tokensOf(`${OLD}${change || ''}`);
      await http()
        .patch('/auth/me/password')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          currentPassword: `${OLD}${change || ''}`,
          newPassword: `${OLD}${change + 1}`,
        })
        .expect(204);
    }
    expect(linkMails()).toHaveLength(MAX_RESET_MAILS_IN_ALL);
  });

  it('counts no link a new password has killed', async () => {
    for (let asked = 0; asked < MAX_RESET_MAILS; asked++) await link();
    const { accessToken } = await tokensOf(OLD);
    await http()
      .patch('/auth/me/password')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ currentPassword: OLD, newPassword: 'changed in between' })
      .expect(204);

    await reset(tokenOf(await link())).expect(204);
    await signIn(NEW).expect(200);
  });

  it('refuses the link of an account disabled while it is being reset', async () => {
    const credentials = app.get(CredentialsService);
    const replace = credentials.replacePassword.bind(credentials);
    vi.spyOn(credentials, 'replacePassword').mockImplementation(
      async (...args) => {
        await setStatus('disabled');
        return replace(...args);
      },
    );
    const { body } = await reset(tokenOf(await link())).expect(400);
    expect(body).toMatchObject({ errorCode: 'RESET_LINK_INVALID' });
    await setStatus('active');
    await signIn(OLD).expect(200);
  });

  it('counts no mail that failed, and logs neither address nor token', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    vi.spyOn(mailbox, 'send').mockImplementationOnce((message) => {
      throw Object.assign(
        new Error(`550 <An@example.com> blocked ${String(message.text)}`),
        { permanent: true },
      );
    });
    await ask();
    await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
    await vi.waitFor(async () => expect(await liveTokens()).toBe(0));
    const logged = JSON.stringify(error.mock.calls);
    expect(logged).toContain('550 <[recipient]> blocked');
    expect(logged).toMatch(/token=\[token\]/);
    expect(logged).not.toMatch(/an@example\.com/i);
  });

  it('keeps the link of a mail the server may have taken, and sends it once', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const send = vi
      .spyOn(mailbox, 'send')
      .mockRejectedValue(new MailTimeoutError('data', 1));
    await ask();
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
    await quiet();
    expect(send).toHaveBeenCalledOnce();
    expect(await liveTokens()).toBe(1);
  });

  describe('the notice that the password changed', () => {
    it('goes to the account after a reset and an ordinary change, with no link', async () => {
      await reset(tokenOf(await link())).expect(204);
      await vi.waitFor(() => expect(notices()).toHaveLength(1));
      await change(NEW, OLD);
      await vi.waitFor(() => expect(notices()).toHaveLength(2));
      for (const mail of notices()) {
        expect(mail.to[0]!.address).toBe(EMAIL);
        expect(`${mail.html}${mail.text}`).not.toMatch(/https?:|<a /);
      }
    });

    it('is not sent for a change that did not happen', async () => {
      const { accessToken } = await tokensOf(OLD);
      await http()
        .patch('/auth/me/password')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ currentPassword: 'not the password', newPassword: NEW })
        .expect(401);
      await quiet();
      expect(notices()).toHaveLength(0);
    });

    it('spares the address of a pending account, unless a link proved it', async () => {
      await setStatus('pending');
      await change(OLD, 'changed in between');
      await quiet();
      expect(notices()).toHaveLength(0);

      await reset(tokenOf(await link())).expect(204);
      await vi.waitFor(() => expect(notices()).toHaveLength(1));
    });

    it('undoes nothing when it cannot be sent, and logs no address', async () => {
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
      vi.spyOn(mailbox, 'send').mockRejectedValue(
        Object.assign(new Error(`550 <${EMAIL}> blocked`), { permanent: true }),
      );
      await change(OLD, NEW);
      await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
      expect(error.mock.calls[0]![0]).toEqual({
        userId: expect.any(String) as string,
        reason: '550 <[recipient]> blocked',
      });
      await signIn(NEW).expect(200);
    });
  });

  describe('npm run password:reset', () => {
    let command: PasswordCommand;
    let context: TestingModule;

    beforeAll(async () => {
      context = await Test.createTestingModule({
        imports: [PasswordCommandModule],
      })
        .overrideProvider(PasswordHasher)
        .useValue(new PasswordHasher({ logN: 10 }))
        .overrideProvider(MailTransport)
        .useValue(mailbox)
        .compile();
      await context.init();
      command = context.get(PasswordCommand);
    });
    afterAll(() => context?.close());

    it('sets a password, ends every token, and keeps role and status', async () => {
      await setStatus('pending');
      const before = await tokensOf(OLD);
      await command.setPassword(
        await command.accountOf(' An@Example.com '),
        NEW,
      );

      await me(before.accessToken).expect(401);
      await http()
        .post('/auth/refresh')
        .send({ refreshToken: before.refreshToken })
        .expect(401);
      await signIn(OLD).expect(401);
      const { body } = await me((await tokensOf(NEW)).accessToken).expect(200);
      expect(body).toMatchObject({ role: 'admin', status: 'pending' });
      await vi.waitFor(() => expect(notices()).toHaveLength(1));
    });

    it('refuses an unknown or disabled account, and a password against the rules', async () => {
      const account = await command.accountOf(EMAIL);
      await expect(command.setPassword(account, 'short')).rejects.toThrow(
        '8 to 128 characters',
      );
      await expect(command.accountOf('nobody@example.com')).rejects.toThrow(
        'No account has nobody@example.com',
      );
      await setStatus('disabled');
      await expect(command.accountOf(EMAIL)).rejects.toThrow('is disabled');
      await setStatus('active');
      await signIn(OLD).expect(200);
    });
  });

  describe('the page', () => {
    const post = (body: Record<string, string>) =>
      http().post('/reset-password').type('form').send(body);

    it('shows a form, never cached, and spends nothing', async () => {
      const url = await link();
      for (let opened = 0; opened < 2; opened++) {
        const page = await http()
          .get(`${url.pathname}${url.search}`)
          .expect(200)
          .expect('Content-Type', /html/)
          .expect('Cache-Control', 'no-store')
          .expect('Referrer-Policy', 'same-origin');
        expect(page.text).toContain(`value="${tokenOf(url)}"`);
      }
      await http().get('/reset-password').expect(400);
    });

    it('asks again for a password it cannot take, then sets it', async () => {
      const token = tokenOf(await link());
      const short = await post({
        token,
        password: 'short',
        confirmation: 'short',
      }).expect(400);
      expect(short.text).toContain('từ 8 đến 128 ký tự');
      expect(short.text).toContain(`value="${token}"`);
      const differs = await post({
        token,
        password: NEW,
        confirmation: OLD,
      }).expect(400);
      expect(differs.text).toContain('không khớp');

      const body = { token, password: NEW, confirmation: NEW };
      expect((await post(body).expect(200)).text).toContain('Đã đổi mật khẩu');
      expect((await post(body).expect(400)).text).toContain(
        'Liên kết không dùng được',
      );
      await post({}).expect(400);
      // Not a password problem: no link is this long.
      const long = await post({ ...body, token: 'x'.repeat(513) }).expect(400);
      expect(long.text).toContain('Liên kết không dùng được');
      await signIn(NEW).expect(200);
    });
  });
});
