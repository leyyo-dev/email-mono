import { testResets } from '@leyyo/core';
import {
  emails,
  EmailUncertainSendError,
  sendOutcome,
  type EmailAttachment,
  type EmailMessage,
  type EmailSent,
} from '@leyyo/email';
import {
  QUEUE_DEFAULT_NAME,
  queues,
  type AddInput,
  type Job,
  type ProcessOptions,
  type Processor,
} from '@leyyo/queue';
import type { Mail } from '../mail.ts';
import { mailer } from '../mailer.ts';

/** The queue mails wait in by default: `<domain>.<command>`. */
export const MAIL_QUEUE = 'emails.send-mail';

/** A file of a queued mail as JSON keeps it: text as it is, bytes in base64. */
export interface MailJobAttachment {
  readonly filename: string;
  readonly text?: string;
  readonly base64?: string;
  readonly contentType?: string;
  readonly contentId?: string;
}

/** The data of a queued mail: rendered when it was queued, sent by the worker as it is. */
export interface MailJobData {
  /** The name of the e-mail connection in `emails`, resolved when the job runs. */
  readonly connection: string;
  /** The template it was rendered from, for the logs of the queue. */
  readonly template: string;
  /** The rendered message without its files. */
  readonly message: Omit<EmailMessage, 'attachments'>;
  /** Its files; none when it has none. */
  readonly attachments?: readonly MailJobAttachment[];
}

/** Where queued mails wait (`mailQueue.configure(...)`). */
export interface MailQueueOptions {
  /** The queue connection (`queues.get(name)`); `main` by default. */
  readonly connection?: string;
  /** The queue; `emails.send-mail` (`MAIL_QUEUE`) by default. */
  readonly queue?: string;
}

/** How a mail is queued: the options of a job of `@leyyo/queue`, its data made by the queue. */
export type MailQueueAddInput = Omit<AddInput<MailJobData>, 'data' | 'dataVersion'>;

/** How queued mails are taken: the options of a worker of `@leyyo/queue`, its handler the queue's. */
export type MailQueueProcessOptions = Omit<ProcessOptions<MailJobData>, 'queue' | 'handler'>;

/**
 * Sends mails later through a job queue of `@leyyo/queue`: `add` renders the mail now, in the
 * language and with the data of the call, and adds the message as a job; `process` starts the
 * worker that sends the jobs through their e-mail connections.
 */
export interface MailQueue {
  /** The options in force. */
  readonly options: MailQueueOptions;
  /** Sets the queue connection and the queue, once at startup; the options not given stay. */
  configure(options: MailQueueOptions): void;
  /**
   * Renders the mail (`mailer.preview`) and adds it to the queue; answers the id of the job. Its
   * files are kept with the job (bytes in base64), so large files make large jobs.
   * @throws {DeveloperError} Those of `mailer.preview`, `leyyo.email.not-found` for an unknown
   * e-mail connection and `leyyo.queue.not-found` for an unknown queue connection.
   * @throws {TemplateRenderError} When a template cannot be rendered with the mail's data.
   */
  add<D extends object>(mail: Mail<D>, input?: MailQueueAddInput): Promise<string>;
  /**
   * Starts the worker of the queue in this process: every job is sent through the e-mail
   * connection of its name. A mail that was surely not sent fails the try, and the queue tries it
   * again while its tries are left; one that is refused, or that may have gone, fails its job at
   * once (see `sendJob`). Only a pod that dies after the send and before the job ends sends twice.
   * @throws {DeveloperError} Those of `process` of `@leyyo/queue`.
   */
  process(options?: MailQueueProcessOptions): Promise<Processor>;
  /**
   * Sends one queued mail now: what the worker of `process` does with each job, for a worker of
   * the application's own (`@OnJob`) or a job pushed by a platform.
   * A mail that may have gone is not to be sent again: its error is a 422, which ends the tries of
   * a job, unless the message has a `messageId` of its own: every try then carries the same one, so
   * the receiver drops the copy.
   * @throws {EmailUncertainSendError} when the mail may have gone.
   * @throws {EmailInvalidError} and the other errors of `EmailBase.send`.
   */
  sendJob(data: MailJobData): Promise<EmailSent>;
  /** Only for tests: back to the default options. */
  $testReset(): void;
}

class MailQueueImpl implements MailQueue {
  private _options: MailQueueOptions = {};

  get options(): MailQueueOptions {
    return this._options;
  }

  configure(options: MailQueueOptions): void {
    this._options = { ...this._options, ...options };
  }

  async add<D extends object>(mail: Mail<D>, input: MailQueueAddInput = {}): Promise<string> {
    const { connection, template, attachments, ...message } = await mailer.preview(mail);
    emails.get(connection);
    const stored = (attachments ?? []).map((i) => this._store(i));
    const data: MailJobData = {
      connection,
      template,
      message,
      ...(stored.length === 0 ? {} : { attachments: stored }),
    };
    return await queues.get(this._connection()).add(this._queue(), { ...input, data });
  }

  async process(options: MailQueueProcessOptions = {}): Promise<Processor> {
    return await queues.get(this._connection()).process<MailJobData>({
      ...options,
      queue: this._queue(),
      handler: async (job: Job<MailJobData>) => {
        await this.sendJob(job.data);
      },
    });
  }

  async sendJob(data: MailJobData): Promise<EmailSent> {
    const attachments = (data.attachments ?? []).map((i) => this._restore(i));
    const email = emails.get(data.connection);
    try {
      return await email.send({
        ...data.message,
        ...(attachments.length === 0 ? {} : { attachments }),
      });
    } catch (e) {
      if (data.message.messageId !== undefined || !sendOutcome.isUncertain(e)) {
        throw e;
      }
      throw EmailUncertainSendError.from(e, {
        connection: email.name,
        driver: email.tech,
        op: 'send',
      });
    }
  }

  $testReset(): void {
    this._options = {};
  }

  private _connection(): string {
    return this._options.connection ?? QUEUE_DEFAULT_NAME;
  }

  private _queue(): string {
    return this._options.queue ?? MAIL_QUEUE;
  }

  /** A file as JSON keeps it. */
  private _store(attachment: EmailAttachment): MailJobAttachment {
    return {
      filename: attachment.filename,
      ...(typeof attachment.content === 'string'
        ? { text: attachment.content }
        : { base64: Buffer.from(attachment.content).toString('base64') }),
      ...(attachment.contentType === undefined ? {} : { contentType: attachment.contentType }),
      ...(attachment.contentId === undefined ? {} : { contentId: attachment.contentId }),
    };
  }

  /** A file of a job as the connection takes it. */
  private _restore(attachment: MailJobAttachment): EmailAttachment {
    return {
      filename: attachment.filename,
      content:
        attachment.base64 === undefined
          ? (attachment.text ?? '')
          : Buffer.from(attachment.base64, 'base64'),
      ...(attachment.contentType === undefined ? {} : { contentType: attachment.contentType }),
      ...(attachment.contentId === undefined ? {} : { contentId: attachment.contentId }),
    };
  }
}

/** Sends mails later through a job queue: `await mailQueue.add(new OrderShippedMail(order))`. */
export const mailQueue: MailQueue = new MailQueueImpl();

// Back to the start in a test: testResets.$testRun() of @leyyo/core.
testResets.register('leyyo.email.mail.queue', () => {
  mailQueue.$testReset();
});
