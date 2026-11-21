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
 * A message to send. It has at least one recipient in `to`, `cc` or `bcc`, a subject, and a text
 * or an HTML body (or both); `from` falls back to the connection's own sender.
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
  /** The subject; never empty. */
  readonly subject: string;
  /** The plain text body. */
  readonly text?: string;
  /** The HTML body. */
  readonly html?: string;
  /** The files sent with the message. */
  readonly attachments?: readonly EmailAttachment[];
  /**
   * Headers of the message (`List-Unsubscribe`); the headers the message's own fields set (`From`,
   * `To`, `Subject`, ...) are refused here.
   */
  readonly headers?: Readonly<Record<string, string>>;
  /** Tags the provider keeps with the message, for its reports; drivers without tags drop them. */
  readonly tags?: readonly string[];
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

/**
 * A message as every driver gets it from `EmailBase.send`: checked, its sender resolved, every
 * recipient a `WireAddress`, every list present (empty when the message had none).
 */
export interface WireEmail {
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
  /** The subject. */
  readonly subject: string;
  /** The plain text body, when given. */
  readonly text?: string;
  /** The HTML body, when given. */
  readonly html?: string;
  /** The files. */
  readonly attachments: readonly WireAttachment[];
  /** The headers of the message. */
  readonly headers: Readonly<Record<string, string>>;
  /** The tags. */
  readonly tags: readonly string[];
}
