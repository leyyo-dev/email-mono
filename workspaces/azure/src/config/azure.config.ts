import { Config, Field, Sealed, Secret } from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';

/** The FQN of `EmailAzureConfig`, its token in `.configure(...)`. */
export const EMAIL_AZURE_CONFIG = 'leyyo.email.azure.EmailAzureConfig';

/** The sign-in address of Entra ID when the options give none (the global cloud). */
export const EMAIL_AZURE_LOGIN_URL = 'https://login.microsoftonline.com/';

/** The address of Microsoft Graph v1.0 when the options give none (the global cloud). */
export const EMAIL_AZURE_GRAPH_URL = 'https://graph.microsoft.com/v1.0/';

/** The scope of the application token: every application permission granted on Graph. */
export const EMAIL_AZURE_SCOPE = 'https://graph.microsoft.com/.default';

/**
 * The most bytes of attachments one message may carry, all files together: 3 MB. Graph takes a
 * `sendMail` request of about 4 MB, and base64 makes the files a third larger.
 */
export const EMAIL_AZURE_MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024;

/** The options of a Microsoft Graph connection. */
export interface EmailAzureOptions extends EmailOptions {
  /** The tenant of the application: its id (a GUID) or one of its domains. */
  readonly tenantId: string;
  /** The application (client) id of the app registration. */
  readonly clientId: string;
  /** A client secret of the app registration. */
  readonly clientSecret: string;
  /** The sign-in address of Entra ID; `https://login.microsoftonline.com/` when missing. */
  readonly loginUrl?: string | undefined;
  /** The address of Graph; `https://graph.microsoft.com/v1.0/` when missing. */
  readonly graphUrl?: string | undefined;
  /** Whether a copy of every message is kept in the mailbox's Sent Items; `false` when missing. */
  readonly saveToSentItems?: boolean | undefined;
}

/**
 * The config of a Microsoft Graph connection, `EMAIL_AZURE_*`, read only when a connection uses it
 * (`.configure(EMAIL_AZURE_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(EMAIL_AZURE_CONFIG, { prefix: 'EMAIL_AZURE', onDemand: true })
export class EmailAzureConfig implements EmailAzureOptions {
  /** `EMAIL_AZURE_TENANT_ID`: the tenant, its id or one of its domains. */
  @Field('leyyo.core.PlainText') @Sealed() tenantId!: string;
  /** `EMAIL_AZURE_CLIENT_ID`: the application (client) id. */
  @Field('leyyo.core.PlainText') @Sealed() clientId!: string;
  /** `EMAIL_AZURE_CLIENT_SECRET`: a client secret of the application. */
  @Field('leyyo.core.PlainText') @Secret() @Sealed() clientSecret!: string;
  /** `EMAIL_AZURE_LOGIN_URL`: the sign-in address; `https://login.microsoftonline.com/` when missing. */
  @Field('leyyo.core.PlainText | undefined') @Sealed() loginUrl: string | undefined;
  /** `EMAIL_AZURE_GRAPH_URL`: the address of Graph; `https://graph.microsoft.com/v1.0/` when missing. */
  @Field('leyyo.core.PlainText | undefined') @Sealed() graphUrl: string | undefined;
  /** `EMAIL_AZURE_FROM`: the mailbox that sends the messages that give no sender. */
  @Field('leyyo.core.PlainText | undefined') from: string | undefined;
  /** `EMAIL_AZURE_SAVE_TO_SENT_ITEMS`: whether a copy goes to Sent Items; `false` when missing. */
  @Field('boolean | undefined') @Sealed() saveToSentItems: boolean | undefined;
  /** `EMAIL_AZURE_CONNECT_TIMEOUT_MS`: how long the first token may take at connect; 10 s when missing. */
  @Field('leyyo.core.Integer | undefined') connectTimeoutMs: number | undefined;
  /** `EMAIL_AZURE_CALL_TIMEOUT_MS`: how long one send or ping may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined') callTimeoutMs: number | undefined;
}
