import { logger } from '@leyyo/core';
import type { NotificationChannel, NotificationDelivery } from '@leyyo/entity';
import type { EmailMessage, EmailRecipient, EmailTemplate } from '../message.ts';
import { EMAIL_DEFAULT_NAME } from '../base.ts';
import { emails } from '../pool.ts';
import { sendOutcome } from '../send-outcome.ts';
import { FQN } from '../leyyo/namespace.ts';

const log = logger.named(FQN.of('EmailNotificationChannel'));

/** How `EmailNotificationChannel` sends. */
export interface EmailNotificationChannelOptions {
  /** Its name, which notifications and recipients choose it by; `mail` by default. */
  readonly name?: string;
  /** The name of the connection in `emails` it sends through; `main` (`EMAIL_DEFAULT_NAME`) by default. */
  readonly connection?: string;
  /** The sender; the connection's `from` when missing. */
  readonly from?: EmailRecipient;
  /**
   * Where a delivery goes when the recipient gave no mail address (`delivery.address`): looks it
   * up (the user's address by `delivery.recipient.id`). A delivery left without one is skipped.
   */
  readonly addressOf?: (
    delivery: NotificationDelivery,
  ) => Promise<string | undefined> | string | undefined;
  /**
   * The domain of the `Message-ID` made from the delivery's id (`<id@domain>`), so a delivery the
   * outbox hands over twice is the same message for the receiver. Only for drivers that take a
   * `messageId` (`smtp`, `gmail`, `oracle`); the others refuse it, so it is off by default. With
   * it a mail that may have gone is sent again; without it, it is not (`isUncertain`).
   */
  readonly messageIdDomain?: string;
}

/**
 * Sends the notifications of `@leyyo/entity` (entity-23) by mail: a `NotificationChannel` that
 * the application adds with `notifier.use(new EmailNotificationChannel())`. The content of a
 * delivery is what the notification renders for the channel (`render('mail', recipient)`):
 * `subject` and `text` or `html` (or `template`, `{ id, data }`, and `tags`); other fields are
 * left out. It goes through the connection of its name in `emails`, to `delivery.address` (the
 * recipient's `addresses.mail`) or the address `addressOf` finds.
 */
export class EmailNotificationChannel implements NotificationChannel {
  readonly name: string;
  private readonly _options: EmailNotificationChannelOptions;

  constructor(options: EmailNotificationChannelOptions = {}) {
    this.name = options.name ?? 'mail';
    this._options = options;
  }

  /**
   * Sends one delivery. A recipient without a mail address is skipped (logged): trying again
   * would not find one. A message the connection refuses rejects, so the delivery stays in the
   * outbox.
   * @throws {DeveloperError} `leyyo.email.not-found` for a connection not attached, and the
   * errors of the connection's `send` (`EmailInvalidError` for content without a subject or body).
   */
  async send(delivery: NotificationDelivery): Promise<void> {
    const address = delivery.address ?? (await this._options.addressOf?.(delivery));
    if (address === undefined || address === '') {
      log.warn('a mail notification without an address is skipped', {
        notification: delivery.notification,
        recipient: delivery.recipient.id,
        delivery: delivery.id,
      });
      return;
    }
    await emails
      .get(this._options.connection ?? EMAIL_DEFAULT_NAME)
      .send(this._messageOf(delivery, address));
  }

  /**
   * Whether a mail whose `send` failed may have gone (a timeout, a connection that broke, a 5xx),
   * so the notifier does not send it again. Never with `messageIdDomain`: the copy has the same
   * `Message-ID`, so the receiver drops it.
   */
  isUncertain(error: unknown): boolean {
    return this._options.messageIdDomain === undefined && sendOutcome.isUncertain(error);
  }

  /** The message of a delivery: its address and the mail fields of its content. */
  private _messageOf(delivery: NotificationDelivery, address: string): EmailMessage {
    const { content } = delivery;
    const subject = this._text(content['subject']);
    const text = this._text(content['text']);
    const html = this._text(content['html']);
    const template = this._template(content['template']);
    const tags = Array.isArray(content['tags'])
      ? content['tags'].filter((i): i is string => typeof i === 'string')
      : undefined;
    const { from, messageIdDomain } = this._options;
    return {
      to: address,
      ...(from === undefined ? {} : { from }),
      ...(subject === undefined ? {} : { subject }),
      ...(text === undefined ? {} : { text }),
      ...(html === undefined ? {} : { html }),
      ...(template === undefined ? {} : { template }),
      ...(tags === undefined || tags.length === 0 ? {} : { tags }),
      ...(messageIdDomain === undefined
        ? {}
        : { messageId: `<${delivery.id}@${messageIdDomain}>` }),
    };
  }

  /** A text field of the content; anything else is left out. */
  private _text(value: unknown): string | undefined {
    return typeof value === 'string' ? value : undefined;
  }

  /** The template of the content, `{ id, data }`; another shape is left out. */
  private _template(value: unknown): EmailTemplate | undefined {
    const t = value as { id?: unknown; data?: unknown } | null | undefined;
    if (typeof t !== 'object' || t === null || typeof t.id !== 'string') {
      return undefined;
    }
    return typeof t.data === 'object' && t.data !== null
      ? { id: t.id, data: t.data as Readonly<Record<string, unknown>> }
      : { id: t.id };
  }
}
