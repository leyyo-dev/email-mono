import { Config, Field, Sealed, Secret } from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';

/** The FQN of `EmailGmailConfig`, its token in `.configure(...)`. */
export const EMAIL_GMAIL_CONFIG = 'leyyo.email.gmail.EmailGmailConfig';

/** Google's token endpoint when the options give none; also the `aud` of the JWT. */
export const EMAIL_GMAIL_TOKEN_URL = 'https://oauth2.googleapis.com/token';

/** The address of the Gmail API v1 when the options give none. */
export const EMAIL_GMAIL_API_URL = 'https://gmail.googleapis.com/gmail/v1/';

/** The only scope the driver asks for: sending, nothing else of the mailbox. */
export const EMAIL_GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.send';

/**
 * The options of a Google Workspace (Gmail API) connection: a service account with domain-wide
 * delegation of `https://www.googleapis.com/auth/gmail.send`, which acts as the sending mailbox.
 */
export interface EmailGmailOptions extends EmailOptions {
  /** The e-mail of the service account (`client_email` of its key file). */
  readonly clientEmail: string;
  /**
   * The private key of the service account (`private_key` of its key file), PEM; a value with
   * escaped line breaks (`\n`), as an environment variable holds it, is taken too.
   */
  readonly privateKey: string;
  /** The token endpoint; `https://oauth2.googleapis.com/token` when missing (a test server). */
  readonly tokenUrl?: string | undefined;
  /** The address of the Gmail API; `https://gmail.googleapis.com/gmail/v1/` when missing. */
  readonly apiUrl?: string | undefined;
}

/**
 * The config of a Google Workspace connection, `EMAIL_GMAIL_*`, read only when a connection uses
 * it (`.configure(EMAIL_GMAIL_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(EMAIL_GMAIL_CONFIG, { prefix: 'EMAIL_GMAIL', onDemand: true })
export class EmailGmailConfig implements EmailGmailOptions {
  /** `EMAIL_GMAIL_CLIENT_EMAIL`: the e-mail of the service account. */
  @Field('leyyo.core.PlainText') @Sealed() clientEmail!: string;
  /** `EMAIL_GMAIL_PRIVATE_KEY`: the private key of the service account, PEM. */
  @Field('leyyo.core.PlainText') @Secret() @Sealed() privateKey!: string;
  /** `EMAIL_GMAIL_TOKEN_URL`: the token endpoint; Google's when missing. */
  @Field('leyyo.core.PlainText | undefined') @Sealed() tokenUrl: string | undefined;
  /** `EMAIL_GMAIL_API_URL`: the address of the Gmail API; Google's when missing. */
  @Field('leyyo.core.PlainText | undefined') @Sealed() apiUrl: string | undefined;
  /** `EMAIL_GMAIL_FROM`: the mailbox that sends the messages that give no sender. */
  @Field('leyyo.core.PlainText | undefined') from: string | undefined;
  /** `EMAIL_GMAIL_CONNECT_TIMEOUT_MS`: how long the first token may take at connect; 10 s when missing. */
  @Field('leyyo.core.Integer | undefined') connectTimeoutMs: number | undefined;
  /** `EMAIL_GMAIL_CALL_TIMEOUT_MS`: how long one send or ping may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined') callTimeoutMs: number | undefined;
}
