import { Fqn } from '@leyyo/core';
import { BaseDelayedJob, DelayedJob, type DelayedJobContext } from '@leyyo/delayed';
import type { RecordTie, SkipWhen } from '@leyyo/delayed-entity';
import type { EmailAttachment, EmailMessage } from '../message.ts';
import { emails } from '../pool.ts';
import { sendOutcome } from '../send-outcome.ts';
import { EmailUncertainSendError } from '../email-uncertain-send.error.ts';
import { FQN } from '../leyyo/namespace.ts';

/** An attachment as JSON keeps it: text as it is, bytes in base64. */
export interface StoredAttachment {
  readonly filename: string;
  readonly text?: string;
  readonly base64?: string;
  readonly contentType?: string;
  readonly contentId?: string;
}

/** The data of a scheduled mail: the connection by its name, the message and its records. */
export interface EmailSendData {
  /** The name of the connection in `emails`, resolved when the job runs. */
  readonly connection: string;
  /** The message without its attachments, as JSON keeps it. */
  readonly message: Omit<EmailMessage, 'attachments'>;
  readonly attachments?: readonly StoredAttachment[];
  /** Records the mail is about: it is not sent once they are gone (`@leyyo/delayed-entity`). */
  readonly records?: readonly RecordTie[];
  readonly skipWhen?: SkipWhen;
}

/**
 * Sends a scheduled mail through the connection of its name, whatever driver is attached to it
 * when the job runs (`emailSchedule.send`). A mail that may have gone is never sent again by
 * itself (see `run`); only a pod that dies after the send and before the job is removed sends it
 * again.
 */
@Fqn(FQN)
@DelayedJob()
export class EmailSendJob extends BaseDelayedJob<EmailSendData> {
  /** Skips the mail when its records are gone; asks `@leyyo/delayed-entity` only when it has some. */
  override async findSkipReason(
    ctx: DelayedJobContext<EmailSendData>,
  ): Promise<string | undefined> {
    const records = ctx.data.records ?? [];
    if (records.length === 0) {
      return undefined;
    }
    const { recordTies } = await import('@leyyo/delayed-entity');
    return recordTies.check({
      records,
      ...(ctx.data.skipWhen === undefined ? {} : { skipWhen: ctx.data.skipWhen }),
    });
  }

  /**
   * Sends the mail now; a refused mail fails the try (a 4xx parks the job at once), and one that
   * was surely not sent is tried again. One that may have gone is parked at once, unless it has a
   * `messageId` of its own: every try then carries the same one, so the receiver drops the copy.
   * @throws {EmailUncertainSendError} when the mail may have gone.
   */
  override async run(ctx: DelayedJobContext<EmailSendData>): Promise<void> {
    const attachments = (ctx.data.attachments ?? []).map((i): EmailAttachment => ({
      filename: i.filename,
      content: i.base64 === undefined ? (i.text ?? '') : Buffer.from(i.base64, 'base64'),
      ...(i.contentType === undefined ? {} : { contentType: i.contentType }),
      ...(i.contentId === undefined ? {} : { contentId: i.contentId }),
    }));
    const email = emails.get(ctx.data.connection);
    try {
      await email.send({
        ...ctx.data.message,
        ...(attachments.length === 0 ? {} : { attachments }),
      });
    } catch (e) {
      if (ctx.data.message.messageId !== undefined || !sendOutcome.isUncertain(e)) {
        throw e;
      }
      throw EmailUncertainSendError.from(e, {
        connection: email.name,
        driver: email.tech,
        op: 'send',
      });
    }
  }
}
