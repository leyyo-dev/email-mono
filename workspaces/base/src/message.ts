/** A mailbox: its address and the name shown with it. */
export interface EmailAddress {
  /** The address, `ada@mail.example`. */
  readonly address: string;
  /** The name shown with it, `Ada Lovelace`; none when missing. */
  readonly name?: string;
}

/**
 * A recipient or a sender: a mailbox, or a string with the address alone (`ada@mail.example`) or
 * with a name (`Ada Lovelace <ada@mail.example>`, `"Lovelace, Ada" <ada@mail.example>`).
 * @see RFC 5322 section 3.4
 */
export type EmailRecipient = string | EmailAddress;

/** A file sent with a message. */
export interface EmailAttachment {
  /** The name of the file, as the recipient sees it: `invoice-2026-11.pdf`. */
  readonly filename: string;
  /** The bytes of the file, or text, sent as UTF-8. */
  readonly content: Uint8Array | string;
  /** The media type, `application/pdf`; the driver or the provider guesses it when missing. */
  readonly contentType?: string;
  /** The id an inline image is referred to by from the HTML (`<img src="cid:logo">`). */
  readonly contentId?: string;
}

/**
 * A template stored at the provider, filled with `data` when the message is sent: the provider
 * renders the subject and the bodies. Drivers whose provider has no stored templates refuse it
 * (`EmailInvalidError`, `field: 'template'`) before the call.
 */
export interface EmailTemplate {
  /**
   * The provider's id or name of the template, as a string: `welcome`, `d-8f1c...` (SendGrid),
   * `4815162` (Brevo, Mailjet, Tencent and Postmark ids are numbers; such a driver refuses an id
   * that is not one).
   */
  readonly id: string;
  /**
   * The variables of the template, as the provider's template language reads them. They may hold
   * personal data: the package never logs or prints them.
   */
  readonly data?: Readonly<Record<string, unknown>>;
}

/**
 * A message to send. It has at least one recipient in `to`, `cc` or `bcc`, and either its own
 * content (a subject, and a text or an HTML body, or both) or a `template` of the provider (no
 * body; the subject optional, the template's own when missing); `from` falls back to the
 * connection's own sender.
 */
export interface EmailMessage {
  /** The sender; the connection's `from` when missing. */
  readonly from?: EmailRecipient;
  /** The recipients. */
  readonly to: EmailRecipient | readonly EmailRecipient[];
  /** The recipients of a copy. */
  readonly cc?: EmailRecipient | readonly EmailRecipient[];
  /** The recipients of a copy no other recipient sees. */
  readonly bcc?: EmailRecipient | readonly EmailRecipient[];
  /** Where answers go; the sender when missing. */
  readonly replyTo?: EmailRecipient;
  /**
   * The subject; never empty. Required without `template`; with it, optional (the template's
   * subject when missing), and refused by drivers whose provider takes the subject only from the
   * template.
   */
  readonly subject?: string;
  /**
   * The plain text body; refused with `template`. Without it a message with `html` gets a text
   * part written from the HTML (blocks as paragraphs, links with their target), as a mail with
   * HTML only is read worse by spam filters; `false` sends the HTML alone.
   */
  readonly text?: string | false;
  /** The HTML body; refused with `template`. */
  readonly html?: string;
  /**
   * A template stored at the provider, instead of `text` and `html`; refused by the drivers
   * whose provider has none.
   */
  readonly template?: EmailTemplate;
  /** The files sent with the message. */
  readonly attachments?: readonly EmailAttachment[];
  /**
   * Headers of the message (`List-Unsubscribe`); the headers the message's own fields set (`From`,
   * `To`, `Subject`, ...) are refused here.
   */
  readonly headers?: Readonly<Record<string, string>>;
  /** Tags the provider keeps with the message, for its reports; drivers without tags drop them. */
  readonly tags?: readonly string[];
  /**
   * The `Message-ID` of the message, `<id@domain>` (RFC 5322 section 3.6.4), instead of one the
   * library or the provider makes. Give the same one on every try of a message (derived from the
   * id of the job that sends it), so a receiver that took an earlier try sees the same message
   * and drops the copy. Only drivers that write the message themselves take it (`smtp`, `gmail`,
   * `oracle`); the others refuse it with `EmailInvalidError` (`field: 'message-id'`), before
   * anything is sent.
   */
  readonly messageId?: string;
  /**
   * A key of the message that stays the same over its tries (the id of the job or of the outbox
   * event that sends it): the `Message-ID` is made from it and the domain of the sender,
   * `<key@domain>`, so the caller needs no domain of its own. A key of other characters than a
   * dot-atom (RFC 5322 section 3.2.3) is written in base64url, `<b64.…@domain>`. Taken by the
   * drivers that take `messageId`; given with `messageId`, or blank, it is refused with
   * `EmailInvalidError` (`field: 'message-id'`).
   * @see RFC 5322 3.6.4
   */
  readonly idempotencyKey?: string;
}

/** What the provider answered for a sent message. */
export interface EmailSent {
  /** The id the provider gave the message. */
  readonly messageId: string;
  /** The addresses the provider accepted, without names. */
  readonly accepted: readonly string[];
}

/** A mailbox as drivers get it: checked, its domain in lower case. */
export interface WireAddress {
  /** The address, its domain in lower case: `Ada@mail.example`. */
  readonly address: string;
  /** The name shown with it; none when missing. */
  readonly name?: string;
  /**
   * The mailbox as a header writes it: `"Ada Lovelace" <Ada@mail.example>`, the address alone
   * without a name. The name is a quoted string in UTF-8; a driver that writes the header itself
   * encodes it for a server without UTF-8 support.
   * @see RFC 5322 section 3.4
   * @see RFC 6532
   */
  readonly formatted: string;
}

/** A file as drivers get it: its content in bytes. */
export interface WireAttachment {
  /** The name of the file. */
  readonly filename: string;
  /** The bytes of the file; text was turned into UTF-8. */
  readonly content: Uint8Array;
  /** The media type, when given. */
  readonly contentType?: string;
  /** The id an inline image is referred to by, when given. */
  readonly contentId?: string;
}

/** A template as drivers get it: its id checked, its data always present. */
export interface WireTemplate {
  /** The provider's id or name of the template, without surrounding spaces. */
  readonly id: string;
  /** The variables; empty when the message gave none. Never logged. */
  readonly data: Readonly<Record<string, unknown>>;
}

/** What every message has, with its own content or with a template. */
interface WireEmailHead {
  /** The sender: the message's, or the connection's. */
  readonly from: WireAddress;
  /** The recipients. */
  readonly to: readonly WireAddress[];
  /** The recipients of a copy. */
  readonly cc: readonly WireAddress[];
  /** The recipients of a hidden copy. */
  readonly bcc: readonly WireAddress[];
  /** Where answers go, when given. */
  readonly replyTo?: WireAddress;
  /** Every address of `to`, `cc` and `bcc`, once each, in that order: the envelope's recipients. */
  readonly recipients: readonly string[];
  /** The files. */
  readonly attachments: readonly WireAttachment[];
  /** The headers of the message. */
  readonly headers: Readonly<Record<string, string>>;
  /** The tags. */
  readonly tags: readonly string[];
  /** The `Message-ID` the message gives, with its angle brackets; the library's own when missing. */
  readonly messageId?: string;
}

/** A message with its own content: a subject and a text or an HTML body. */
export interface WireContentEmail extends WireEmailHead {
  /** The subject. */
  readonly subject: string;
  /** The plain text body, when given. */
  readonly text?: string;
  /** The HTML body, when given. */
  readonly html?: string;
  /** None: the message has its own content. */
  readonly template?: undefined;
}

/** A message sent with a template of the provider: no body, the subject when given. */
export interface WireTemplateEmail extends WireEmailHead {
  /** The subject, when given; the template's own otherwise. */
  readonly subject?: string;
  /** None: the template renders the bodies. */
  readonly text?: undefined;
  /** None: the template renders the bodies. */
  readonly html?: undefined;
  /** The template. */
  readonly template: WireTemplate;
}

/**
 * A message as every driver gets it from `EmailBase.send`: checked, its sender resolved, every
 * recipient a `WireAddress`, every list present (empty when the message had none). It has its own
 * content (`WireContentEmail`) or a template (`WireTemplateEmail`); `template === undefined` tells
 * them apart.
 */
export type WireEmail = WireContentEmail | WireTemplateEmail;
