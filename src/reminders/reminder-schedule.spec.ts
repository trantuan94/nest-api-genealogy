import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import type { Env } from '../config/env.js';
import type { ReminderJob } from './reminder-job.js';
import { REMINDER_JOB, ReminderSchedule } from './reminder-schedule.js';

describe('ReminderSchedule', () => {
  const configured: Partial<Env> = {
    MAIL_HOST: 'smtp.example.com',
    MAIL_FROM: 'giapha@example.com',
    PUBLIC_URL: 'https://giapha.example',
    REMINDERS_SECRET: 's'.repeat(32),
    REMINDERS_ENABLED: true,
    REMINDERS_CRON: '0 7 * * *',
  };
  const run = vi.fn<ReminderJob['run']>();
  const registry = new SchedulerRegistry();

  const start = (env: Partial<Env>) => {
    const schedule = new ReminderSchedule(
      { run } as unknown as ReminderJob,
      registry,
      new ConfigService<Env, true>(env),
    );
    schedule.onApplicationBootstrap();
    return schedule;
  };

  const spyOn = (level: 'log' | 'warn' | 'error') =>
    vi.spyOn(Logger.prototype, level).mockImplementation(() => {});

  beforeEach(() => {
    spyOn('log');
    run.mockReset().mockResolvedValue({ sent: 0, failed: 0 });
  });

  afterEach(() => {
    if (registry.doesExist('cron', REMINDER_JOB)) {
      registry.deleteCronJob(REMINDER_JOB);
    }
    vi.restoreAllMocks();
  });

  it('runs at REMINDERS_CRON in Vietnam', () => {
    start(configured);
    const next = registry.getCronJob(REMINDER_JOB).nextDate();
    expect(next.toUTC().toFormat('HH:mm')).toBe('00:00');
  });

  it.each(['MAIL_HOST', 'MAIL_FROM', 'PUBLIC_URL', 'REMINDERS_SECRET'])(
    'is off without %s, and says so',
    (key) => {
      const warn = spyOn('warn');
      start({ ...configured, [key]: undefined });
      expect(registry.doesExist('cron', REMINDER_JOB)).toBe(false);
      expect(warn).toHaveBeenCalledWith(
        { missing: [key] },
        expect.stringContaining('off'),
      );
    },
  );

  it('is off when PUBLIC_URL is not https, and says so', () => {
    const warn = spyOn('warn');
    start({ ...configured, PUBLIC_URL: 'http://giapha.example' });
    expect(registry.doesExist('cron', REMINDER_JOB)).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('https'));
  });

  it('is off, with no warning, when REMINDERS_ENABLED is false', () => {
    const warn = spyOn('warn');
    start({ ...configured, REMINDERS_ENABLED: false });
    expect(registry.doesExist('cron', REMINDER_JOB)).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it('logs a run that fails, and does not reject', async () => {
    const error = spyOn('error');
    run.mockRejectedValue(new Error('database down'));
    await expect(start(configured).tick()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledOnce();
  });

  it('on shutdown tells the run to stop, waits for it, and starts no other', async () => {
    let finish = () => {};
    run.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ sent: 1, failed: 0 });
        }),
    );
    const schedule = start(configured);
    void schedule.tick();
    let closed = false;
    const closing = schedule.onModuleDestroy().then(() => {
      closed = true;
    });
    expect(run.mock.calls[0]![1]!.aborted).toBe(true);
    await new Promise((resolve) => setImmediate(resolve));
    expect(closed).toBe(false);
    finish();
    await closing;
    await schedule.tick();
    expect(run).toHaveBeenCalledOnce();
  });
});
