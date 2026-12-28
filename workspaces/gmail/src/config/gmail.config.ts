import { Config, Field, Sealed, TransportInsecureConfig } from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';
import { gcpCredentials, type GcpCredentialsOptions } from '@leyyo/cloud-gcp';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `EmailGmailConfig`, its token in `.configure(...)`. */
export const EMAIL_GMAIL_CONFIG = FQN.of('EmailGmailConfig');

/** The address of the Gmail API v1 when the options give none. */
export const EMAIL_GMAIL_API_URL = 'https://gmail.googleapis.com/gmail/v1/';

/** The only scope the driver asks for: sending, nothing else of the mailbox. */
export const EMAIL_GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.send';

/**
 * The options of a Google Workspace (Gmail API) connection: a service account with domain-wide
 * delegation of `https://www.googleapis.com/auth/gmail.send`, which acts as the sending mailbox.
 * Its key comes from the credential options of `@leyyo/cloud-gcp` (`credentialsJson`, else the
 * file of `GOOGLE_APPLICATION_CREDENTIALS`).
 */
export interface EmailGmailOptions extends EmailOptions, GcpCredentialsOptions {
  /** The address of the Gmail API; `https://gmail.googleapis.com/gmail/v1/` when missing. */
  readonly apiUrl?: string | undefined;
}

/**
 * The config of a Google Workspace connection, `EMAIL_GMAIL_*`, read only when a connection uses
 * it (`.configure(EMAIL_GMAIL_CONFIG)`). The credential fields come from `@leyyo/cloud-gcp`
 * (`EMAIL_GMAIL_PROJECT_ID` or `GOOGLE_CLOUD_PROJECT`, `_CREDENTIALS_JSON`,
 * `_IMPERSONATE_SERVICE_ACCOUNT`, which domain-wide delegation refuses). The driver uses no Gmail
 * SDK, so there are no other aliases.
 */
@Config(EMAIL_GMAIL_CONFIG, { prefix: 'EMAIL_GMAIL', onDemand: true })
export class EmailGmailConfig extends gcpCredentials.fieldsOf(Object) implements EmailGmailOptions {
  /** `EMAIL_GMAIL_API_URL`: the address of the Gmail API; Google's when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  apiUrl: string | undefined;
  /** `EMAIL_GMAIL_FROM`: the mailbox that sends the messages that give no sender. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `EMAIL_GMAIL_CONNECT_TIMEOUT_MS`: how long the first token may take at connect; 10 s when missing. */
  @Field('leyyo.core.Integer | undefined')
  connectTimeoutMs: number | undefined;
  /** `EMAIL_GMAIL_CALL_TIMEOUT_MS`: how long one send or ping may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `EMAIL_GMAIL_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `EMAIL_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `EMAIL_GMAIL_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
