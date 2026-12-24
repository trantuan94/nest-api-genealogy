import { type INestApplication, Logger } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import {
  InMemoryMailTransport,
  MailTimeoutError,
  MailTransport,
} from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { createClient } from '@redis/client';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import type { Database } from '../src/database/database.js';
import { ReminderJob } from '../src/reminders/reminder-job.js';
import { RemindersRepository } from '../src/reminders/reminders.repository.js';

const day = (april: number) => new Date(Date.UTC(2026, 3, april));
/** The giỗ of mùng 10 tháng 3 is on 26 April 2026: six days on. */
const NOW = day(20);

/**
 * The reminder job on a real PostgreSQL, its mail kept in memory: who gets
 * a mail, what it says, and the claims that keep one from going out twice.
 */
describe('Reminder job (integration)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let job: ReminderJob;
  let editor: Record<string, string>;
  const mailbox = new InMemoryMailTransport();

  beforeAll(async () => {
    const migrator = drizzle({ connection: process.env.DATABASE_URL! });
    try {
      await migrate(migrator, { migrationsFolder: './drizzle' });
    } finally {
      await migrator.$client.end();
    }
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .overrideProvider(MailTransport)
      .useValue(mailbox)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Database>(getDrizzleToken());
    job = app.get(ReminderJob);
  });

  beforeEach(async () => {
    mailbox.clear();
    await db.execute(
      sql`truncate app.reminder_deliveries, app.revisions, app.branches, app.events, app.union_children, app.unions, app.person_names, app.people, app.users, app.refresh_tokens`,
    );
    // The rate limits' counts outlive a test, and a spec file.
    const redis = await createClient({ url: process.env.REDIS_URL }).connect();
    try {
      const keys = await redis.keys(
        `${process.env.CACHE_NAMESPACE}:throttle:*`,
      );
      if (keys.length > 0) await redis.del(keys);
    } finally {
      redis.destroy();
    }
    const id = await account('editor', 'editor', false);
    const { accessToken } = await app
      .get(TokenService)
      .issue(id, { method: 'password' });
    editor = { Authorization: `Bearer ${accessToken}` };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await app?.close();
  });

  const account = async (name: string, role = 'member', enabled = true) => {
    const { rows } = await db.execute<{ id: string }>(
      sql`insert into app.users (email, password_hash, display_name, role, status, reminders_enabled)
          values (${`${name}@example.com`}, 'x', ${name}, ${role}, 'active', ${enabled})
          returning id`,
    );
    return rows[0]!.id;
  };

  /** An account that opted in and is `personId`. */
  const linked = async (name: string, personId: string) => {
    const id = await account(name);
    await db.execute(
      sql`update app.people set account_id = ${id} where id = ${personId}`,
    );
    return id;
  };

  const post = async (path: string, body: object) =>
    (
      await request(app.getHttpServer())
        .post(path)
        .set(editor)
        .send(body)
        .expect(201)
    ).body as { id: string; person: { id: string } };

  const fields = (given: string, gender = 'male') => ({
    surname: 'Nguyễn',
    gender,
    names: [{ kind: 'birth', value: given, isPrimary: true }],
  });

  const dies = (personId: string, date: object = {}) =>
    post(`/people/${personId}/events`, {
      kind: 'death',
      date: { calendar: 'lunar', year: 2020, month: 3, day: 10, ...date },
    });

  /** Tổ, dead on mùng 10 tháng 3 → Cả (+ Dâu) → An. */
  const family = async () => {
    const to = await post('/people', { ...fields('Tổ'), generation: 1 });
    const ca = await post(`/people/${to.id}/children`, fields('Cả'));
    const dau = await post(
      `/people/${ca.person.id}/spouses`,
      fields('Dâu', 'female'),
    );
    const an = await post(`/people/${ca.person.id}/children`, fields('An'));
    await dies(to.id);
    return {
      to: to.id,
      ca: ca.person.id,
      dau: dau.person.id,
      an: an.person.id,
    };
  };

  const recipients = () =>
    mailbox.mails.map((mail) => mail.to[0]!.address).sort();

  const deliveries = async () =>
    (
      await db.execute<{ sent: boolean; occurs_on: string }>(
        sql`select sent_at is not null as sent, occurs_on::text from app.reminder_deliveries`,
      )
    ).rows;

  it('reminds each of the circle in their own words, once', async () => {
    const f = await family();
    await linked('an', f.an);
    await linked('dau', f.dau);

    expect(await job.run(NOW)).toEqual({ sent: 2, failed: 0 });
    expect(recipients()).toEqual(['an@example.com', 'dau@example.com']);
    expect(mailbox.assertSent({ to: 'an@example.com' }).subject).toBe(
      'Giỗ ông nội Nguyễn Tổ: Chủ Nhật, 26/04/2026',
    );
    expect(mailbox.assertSent({ to: 'dau@example.com' }).subject).toMatch(
      /^Giỗ bố chồng Nguyễn Tổ/,
    );
    expect(await deliveries()).toEqual([
      { sent: true, occurs_on: '2026-04-26' },
      { sent: true, occurs_on: '2026-04-26' },
    ]);

    // The next day's run has nothing left to say.
    expect(await job.run(day(21))).toEqual({ sent: 0, failed: 0 });
    expect(mailbox.mails).toHaveLength(2);
  });

  it('reminds nobody who is not kin, linked, opted in, active or living', async () => {
    const f = await family();
    const stranger = await post('/people', fields('Người dưng'));
    await linked('stranger', stranger.id);
    await account('unlinked');
    const an = await linked('an', f.an);
    await db.execute(
      sql`update app.users set reminders_enabled = false where id = ${an}`,
    );
    const ca = await linked('ca', f.ca);
    await db.execute(
      sql`update app.users set status = 'disabled' where id = ${ca}`,
    );
    await linked('dau', f.dau);
    await db.execute(
      sql`update app.people set is_living = false where id = ${f.dau}`,
    );
    expect(await job.run(NOW)).toEqual({ sent: 0, failed: 0 });
    expect(mailbox.mails).toHaveLength(0);
  });

  it('looks from tomorrow to seven days on, and makes up for a missed run', async () => {
    const f = await family();
    await linked('an', f.an);
    expect((await job.run(day(18))).sent).toBe(0);
    expect((await job.run(day(26))).sent).toBe(0);
    expect((await job.run(day(25))).sent).toBe(1);
  });

  it('puts every giỗ due in one mail, less those already reminded of', async () => {
    const f = await family();
    await linked('an', f.an);
    // On mùng 8 tháng 3: 24 April, two days sooner.
    await dies(f.ca, { day: 8, year: 2025 });

    await job.run(day(18));
    expect(mailbox.mails.map((mail) => mail.subject)).toEqual([
      'Giỗ bố Nguyễn Cả: Thứ Sáu, 24/04/2026',
    ]);
    await job.run(NOW);
    expect(mailbox.mails).toHaveLength(2);
    expect(mailbox.mails[1]!.text).not.toContain('Nguyễn Cả');

    await db.execute(sql`truncate app.reminder_deliveries`);
    await job.run(NOW);
    expect(mailbox.mails[2]!.subject).toBe('Nhắc giỗ: 2 giỗ sắp tới');
  });

  it('gives a failed send back to the next run, and goes on to the others', async () => {
    const f = await family();
    await linked('an', f.an);
    await linked('dau', f.dau);
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    // Permanent, so not retried within the run. `an` is the first in line.
    mailbox.failNext(
      Object.assign(
        new Error(
          '550 <An@Example.com> blocked https://giapha.example/x?token=abc.def',
        ),
        {
          permanent: true,
        },
      ),
    );
    expect(await job.run(NOW)).toEqual({ sent: 1, failed: 1 });
    expect(recipients()).toEqual(['dau@example.com']);
    expect(await deliveries()).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        reason:
          '550 <[recipient]> blocked https://giapha.example/x?token=[token]',
      }),
      expect.any(String),
    );

    expect(await job.run(NOW)).toEqual({ sent: 1, failed: 0 });
    expect(recipients()).toEqual(['an@example.com', 'dau@example.com']);
  });

  it('takes a mail the server never answered for as sent, and does not repeat it', async () => {
    const f = await family();
    await linked('an', f.an);
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const send = vi
      .spyOn(mailbox, 'send')
      .mockRejectedValue(new MailTimeoutError('data', 300_000));
    expect(await job.run(NOW)).toEqual({ sent: 1, failed: 0 });
    expect(warn).toHaveBeenCalledOnce();
    expect((await deliveries()).map(({ sent }) => sent)).toEqual([true]);
    await job.run(day(21));
    expect(send).toHaveBeenCalledOnce();
  });

  it('gives back a mail that timed out before it was handed over', async () => {
    const f = await family();
    await linked('an', f.an);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const send = vi
      .spyOn(mailbox, 'send')
      .mockRejectedValue(new MailTimeoutError('connect', 1));
    expect(await job.run(NOW)).toEqual({ sent: 0, failed: 1 });
    expect(send.mock.calls.length).toBeGreaterThan(1);
    expect(await deliveries()).toEqual([]);
  });

  it('leaves out an account that unsubscribed while the run was under way', async () => {
    const f = await family();
    const accounts = [await linked('an', f.an), await linked('dau', f.dau)];
    const send = mailbox.send.bind(mailbox);
    vi.spyOn(mailbox, 'send').mockImplementationOnce(async (...args) => {
      await db.execute(
        sql`update app.users set reminders_enabled = false where id = ${accounts[1]!}`,
      );
      return send(...args);
    });
    expect(await job.run(NOW)).toEqual({ sent: 1, failed: 0 });
    expect(recipients()).toEqual(['an@example.com']);
    expect(await deliveries()).toHaveLength(1);
  });

  it('sends once when several instances run at the same moment', async () => {
    const f = await family();
    await linked('an', f.an);
    const runs = await Promise.all([1, 2, 3, 4].map(() => job.run(NOW)));
    expect(runs.reduce((sum, run) => sum + run.sent, 0)).toBe(1);
    expect(mailbox.mails).toHaveLength(1);
  });

  it('takes over a claim its process died with, but not a fresh or a sent one', async () => {
    const f = await family();
    const an = await linked('an', f.an);
    await app
      .get(RemindersRepository)
      .claim(an, [{ personId: f.to, occursOn: '2026-04-26' }]);
    const claimedAgo = (interval: string) =>
      db.execute(
        sql`update app.reminder_deliveries set claimed_at = now() - ${interval}::interval`,
      );
    expect((await job.run(NOW)).sent).toBe(0);
    await claimedAgo('61 minutes');
    expect((await job.run(NOW)).sent).toBe(1);
    await claimedAgo('2 days');
    expect((await job.run(NOW)).sent).toBe(0);
  });

  it('keeps the claim of a mail that went but could not be marked', async () => {
    const f = await family();
    await linked('an', f.an);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    vi.spyOn(app.get(RemindersRepository), 'markSent').mockRejectedValueOnce(
      new Error('connection lost'),
    );
    expect(await job.run(NOW)).toEqual({ sent: 1, failed: 0 });
    expect(await deliveries()).toHaveLength(1);
    expect((await job.run(NOW)).sent).toBe(0);
  });

  it('sends no further mail once told to stop', async () => {
    const f = await family();
    await linked('an', f.an);
    expect((await job.run(NOW, AbortSignal.abort())).sent).toBe(0);
    expect(await deliveries()).toEqual([]);
  });

  it('carries a link that turns that account’s reminders off', async () => {
    const f = await family();
    const an = await linked('an', f.an);
    await job.run(NOW);
    const mail = mailbox.assertSent({ to: 'an@example.com' });
    const link = mail.link('/reminders/unsubscribe');
    expect(link.origin).toBe('https://giapha.example');
    expect(mail.headers).toMatchObject({
      'List-Unsubscribe': `<${link.href}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
    await request(app.getHttpServer())
      .post(`${link.pathname}${link.search}`)
      .type('form')
      .send('List-Unsubscribe=One-Click')
      .expect(200);
    const { rows } = await db.execute<{ reminders_enabled: boolean }>(
      sql`select reminders_enabled from app.users where id = ${an}`,
    );
    expect(rows[0]!.reminders_enabled).toBe(false);
  });
});
