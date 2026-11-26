import {
  delayedJobs,
  type DelayedTime,
  type ExistsPolicy,
  type ScheduledJob,
} from '@leyyo/delayed';
import type { RecordTie, SkipWhen } from '@leyyo/delayed-entity';
import type { EmailMessage } from '../message.ts';
import { emails } from '../pool.ts';
import { EmailSendJob, type StoredAttachment } from './email-send.job.ts';

/** When and how a scheduled mail goes. */
export type EmailScheduleOptions = DelayedTime & {
  /** One scheduled mail per key (a reminder per invoice); see `delayedJobs.schedule`. */
  readonly key?: string;
  readonly onExists?: ExistsPolicy;
  /** Records the mail is about, from `recordTies.of(...)` of `@leyyo/delayed-entity`. */
  readonly records?: readonly RecordTie[];
  readonly skipWhen?: SkipWhen;
};

/** Sends mail at a time through delayed jobs, whatever driver the connection has. */
export interface EmailSchedule {
  /**
   * Schedules the message on the connection of the name: at its time a delayed job sends it
   * through whatever driver the connection has then. Attachments are kept with the job (bytes in
   * base64), so large files make large jobs. Cancel or move it with `delayedJobs`.
   * @throws {DeveloperError} `leyyo.email.not-found` for an unknown connection, and those of
   * `delayedJobs.schedule`.
   */
  send(
    connection: string,
    message: EmailMessage,
    options: EmailScheduleOptions,
  ): Promise<ScheduledJob>;
}

class EmailScheduleImpl implements EmailSchedule {
  async send(
    connection: string,
    message: EmailMessage,
    options: EmailScheduleOptions,
  ): Promise<ScheduledJob> {
    emails.get(connection);
    const { attachments, ...rest } = message;
    const stored = (attachments ?? []).map((i): StoredAttachment => ({
      filename: i.filename,
      ...(typeof i.content === 'string'
        ? { text: i.content }
        : { base64: Buffer.from(i.content).toString('base64') }),
      ...(i.contentType === undefined ? {} : { contentType: i.contentType }),
      ...(i.contentId === undefined ? {} : { contentId: i.contentId }),
    }));
    const { key, onExists, records, skipWhen, ...when } = options;
    return await delayedJobs.schedule(EmailSendJob, {
      ...when,
      data: {
        connection,
        message: rest,
        ...(stored.length === 0 ? {} : { attachments: stored }),
        ...(records === undefined ? {} : { records }),
        ...(skipWhen === undefined ? {} : { skipWhen }),
      },
      ...(key === undefined ? {} : { key }),
      ...(onExists === undefined ? {} : { onExists }),
    });
  }
}

/** Sends mail at a time: `emailSchedule.send('main', { to, subject, text }, { runAt })`. */
export const emailSchedule: EmailSchedule = new EmailScheduleImpl();
