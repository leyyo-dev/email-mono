import type { EmailAttachment, EmailMessage, EmailRecipient } from '@leyyo/email';
import type { TemplateData } from '@leyyo/template';

/**
 * A subject taken from the texts of the process (`texts.show` of `@leyyo/common-i18n`): the text
 * of `key` under `root` in the language of the call (`callLanguage`), filled with `params`. A text
 * missing in that language shows its key, or the text of a fallback language, and is warned once.
 */
export interface MailSubject {
  /** The root of the text: a package or an entity FQN, `shop.mail`. */
  readonly root: string;
  /** The key under the root: `order-shipped`. */
  readonly key: string;
  /** The values of its `{{name}}` placeholders. */
  readonly params?: Readonly<Record<string, unknown>>;
}

/** Who a mail goes to and its subject: the head of the message. */
export interface MailEnvelope {
  /** The sender; the connection's own `from` when missing. */
  readonly from?: EmailRecipient;
  /** The recipients. */
  readonly to: EmailMessage['to'];
  /** The recipients of a copy. */
  readonly cc?: NonNullable<EmailMessage['cc']>;
  /** The recipients of a copy no other recipient sees. */
  readonly bcc?: NonNullable<EmailMessage['bcc']>;
  /** Where answers go; the sender when missing. */
  readonly replyTo?: EmailRecipient;
  /** The subject: a text as it is, or a text key shown in the language of the call. */
  readonly subject: string | MailSubject;
  /** Headers of the message (`List-Unsubscribe`), as `EmailMessage.headers` takes them. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Tags the provider keeps with the message, for its reports. */
  readonly tags?: readonly string[];
}

/** The body of a mail: a template of `@leyyo/template` and its data. */
export interface MailContent<D extends object = TemplateData> {
  /**
   * The name of the template, as `render` of `@leyyo/template` takes it: `emails/order-shipped`.
   * The HTML body is this template of the HTML engine of the mailer; the text body is the
   * template of the same name of its text engine (`emails/order-shipped.text` with the extension
   * `.text`), when there is one.
   */
  readonly template: string;
  /** The values the template reads. They may hold personal data: they are never logged. */
  readonly data: D;
}

/**
 * A mail of the application, one class per mail, like a Mailable of Laravel: who it goes to and
 * its subject (`envelope`), its body from a template (`content`) and its files (`attachments`).
 * `mailer.send(mail)` renders and sends it, `mailQueue.add(mail)` of `@leyyo/email-mail/queue`
 * renders it now and sends it from a worker, `mailer.preview(mail)` only renders it.
 *
 * ```ts
 * export class OrderShippedMail extends Mail<OrderShippedData> {
 *   constructor(private readonly _order: Order) {
 *     super();
 *   }
 *   envelope(): MailEnvelope {
 *     return { to: this._order.email, subject: { root: 'shop.mail', key: 'order-shipped' } };
 *   }
 *   content(): MailContent<OrderShippedData> {
 *     return { template: 'emails/order-shipped', data: { orderNo: this._order.no } };
 *   }
 * }
 * ```
 */
export abstract class Mail<D extends object = TemplateData> {
  /** The e-mail connection it goes through (`emails.get(name)`); the mailer's when missing. */
  readonly connection?: string;

  /** Who the mail goes to, its subject, headers and tags. */
  abstract envelope(): MailEnvelope;

  /** The template of its body and the template's data. */
  abstract content(): MailContent<D>;

  /** The files sent with it; none unless a mail overrides it. */
  attachments(): readonly EmailAttachment[] | Promise<readonly EmailAttachment[]> {
    return [];
  }
}
