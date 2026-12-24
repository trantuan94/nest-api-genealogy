import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Mailer, MailTimeoutError } from '@nestjs/mail';
import type { Env } from '../config/env.js';
import {
  type Anniversary,
  AnniversariesService,
} from '../events/anniversaries.service.js';
import {
  isoOf,
  julianDayOf,
  solarDayOf,
  todayInVietnam,
} from '../events/event-date.js';
import { kinshipBetween, type KinTree } from '../kinship/kinship.js';
import { KinshipService } from '../kinship/kinship.service.js';
import { fullNameOf } from '../people/person.js';
import { reminderCircles } from './reminder-circle.js';
import { digestMail } from './reminder-digest.js';
import {
  type DueGio,
  type Recipient,
  RemindersRepository,
} from './reminders.repository.js';
import { signUnsubscribeToken } from './unsubscribe-token.js';

export interface ReminderRun {
  /** Mails sent, one per account; one the server never answered for included. */
  sent: number;
  /** Accounts whose mail failed: the next run tries again. */
  failed: number;
}

/**
 * One pass of the giỗ reminders (ADR-0007): each account that asked gets one
 * mail of the giỗ in its circle falling after today and within
 * `REMINDERS_DAYS_AHEAD` days that it was not reminded of yet. A pass that
 * was missed, or a mail that failed, is thereby made up for by the next one.
 */
@Injectable()
export class ReminderJob {
  private readonly logger = new Logger(ReminderJob.name);

  constructor(
    private readonly reminders: RemindersRepository,
    private readonly anniversaries: AnniversariesService,
    private readonly kinships: KinshipService,
    private readonly mailer: Mailer,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Stops between two mails once `signal` aborts. */
  async run(now: Date, signal?: AbortSignal): Promise<ReminderRun> {
    const run: ReminderRun = { sent: 0, failed: 0 };
    const recipients = await this.reminders.recipients();
    if (recipients.length === 0) return run;
    const today = julianDayOf(todayInVietnam(now));
    const daysAhead = this.config.get('REMINDERS_DAYS_AHEAD', { infer: true });
    const { anniversaries } = await this.anniversaries.between(
      {
        from: isoOf(solarDayOf(today + 1)),
        to: isoOf(solarDayOf(today + daysAhead)),
      },
      now,
    );
    if (anniversaries.length === 0) return run;
    const tree = await this.kinships.loadTree();
    const circleOf = reminderCircles(
      tree,
      this.config.get('REMINDERS_MAX_GENERATIONS', { infer: true }),
    );
    const due = anniversaries.map((anniversary) => ({
      anniversary,
      circle: circleOf(anniversary.person.id),
    }));
    for (const listed of recipients) {
      if (signal?.aborted) break;
      let recipient = listed;
      try {
        // Asked again: a slow mail server makes a long run, in which an
        // account may have unsubscribed or been disabled.
        const current = await this.reminders.recipient(listed.id);
        if (!current) continue;
        recipient = current;
        const own = due
          .filter(({ circle }) => circle.has(current.personId))
          .map(({ anniversary }) => anniversary);
        const seen = this.kinships.seenBy(recipient, tree);
        if (await this.remind(recipient, own, seen)) run.sent++;
      } catch (error) {
        run.failed++;
        this.logger.warn(
          { accountId: recipient.id, reason: reasonOf(error, recipient) },
          'A giỗ reminder was not sent; the next run tries again',
        );
      }
    }
    return run;
  }

  /** Whether a mail went out: none does when nothing is left to remind of. */
  private async remind(
    recipient: Recipient,
    own: Anniversary[],
    tree: KinTree,
  ): Promise<boolean> {
    const claimed = await this.reminders.claim(recipient.id, own.map(dueOf));
    if (claimed.length === 0) return false;
    const ids = claimed.map(({ id }) => id);
    const keys = new Set(claimed.map(keyOf));
    try {
      await this.mailer.send({
        to: recipient.email,
        retry: { retryIf: (error) => !mayHaveGone(error) },
        ...digestMail({
          recipientName: recipient.displayName,
          gios: own
            .filter((anniversary) => keys.has(keyOf(dueOf(anniversary))))
            .map((anniversary) => ({
              ...anniversary,
              fullName: fullNameOf(anniversary.person),
              term: kinshipBetween(
                tree,
                recipient.personId,
                anniversary.person.id,
              ).term,
            })),
          unsubscribeUrl: this.unsubscribeUrl(recipient.id),
        }),
      });
    } catch (error) {
      if (!mayHaveGone(error)) {
        await this.reminders.release(ids);
        throw error;
      }
      this.logger.warn(
        { accountId: recipient.id, reason: reasonOf(error, recipient) },
        'The mail server never answered for a giỗ reminder: taken as sent',
      );
    }
    // Past here the mail is gone: a failure must not give the claim back.
    try {
      await this.reminders.markSent(ids);
    } catch (error) {
      this.logger.error(
        { accountId: recipient.id, err: error },
        'A giỗ reminder went out but could not be marked sent: it may go out again',
      );
    }
    return true;
  }

  private unsubscribeUrl(accountId: string): string {
    const base = this.config.getOrThrow('PUBLIC_URL', { infer: true });
    const secret = this.config.getOrThrow('REMINDERS_SECRET', { infer: true });
    const token = signUnsubscribeToken(secret!, accountId);
    return `${base}/reminders/unsubscribe?token=${encodeURIComponent(token)}`;
  }
}

const dueOf = ({ person, date }: Anniversary): DueGio => ({
  personId: person.id,
  occursOn: isoOf(date),
});

const keyOf = ({ personId, occursOn }: DueGio): string =>
  `${personId} ${occursOn}`;

/**
 * Whether the server may have the mail though the send failed: it was handed
 * over and no answer came in time. Sent again, today or tomorrow, it could
 * arrive once for every try.
 */
const mayHaveGone = (error: unknown): boolean =>
  error instanceof MailTimeoutError && error.phase === 'data';

/**
 * An SMTP server's refusal can quote the address it refused, in any case, or
 * a link of the mail, whose token turns reminders off: not for the log.
 */
const reasonOf = (error: unknown, { email }: Recipient): string =>
  (error instanceof Error ? error.message : String(error))
    .replace(
      new RegExp(email.replace(/[^\w@]/g, String.raw`\$&`), 'gi'),
      '[recipient]',
    )
    .replace(/token=\S+/gi, 'token=[token]');
