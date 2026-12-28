import { Config, Field, Sealed, TransportInsecureConfig } from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';
import { azureCredentials, type AzureCredentialsOptions } from '@leyyo/cloud-azure';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `EmailAzureConfig`, its token in `.configure(...)`. */
export const EMAIL_AZURE_CONFIG = FQN.of('EmailAzureConfig');

/** The address of Microsoft Graph v1.0 when the options give none (the global cloud). */
export const EMAIL_AZURE_GRAPH_URL = 'https://graph.microsoft.com/v1.0/';

/** The scope of the application token: every application permission granted on Graph. */
export const EMAIL_AZURE_SCOPE = 'https://graph.microsoft.com/.default';

/**
 * The most bytes of attachments one message may carry, all files together: 3 MB. Graph takes a
 * `sendMail` request of about 4 MB, and base64 makes the files a third larger.
 */
export const EMAIL_AZURE_MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024;

/**
 * The options of a Microsoft Graph connection: the Entra ID credentials of `@leyyo/cloud-azure`
 * (a client secret or certificate of the app registration, a workload or managed identity;
 * `DefaultAzureCredential` without a source) and those of Graph.
 */
export interface EmailAzureOptions extends EmailOptions, AzureCredentialsOptions {
  /** The address of Graph; `https://graph.microsoft.com/v1.0/` when missing. */
  readonly graphUrl?: string | undefined;
  /** Whether a copy of every message is kept in the mailbox's Sent Items; `false` when missing. */
  readonly saveToSentItems?: boolean | undefined;
}

/**
 * The config of a Microsoft Graph connection, `EMAIL_AZURE_*`, read only when a connection uses it
 * (`.configure(EMAIL_AZURE_CONFIG)`). The credential fields come from `@leyyo/cloud-azure`
 * (`EMAIL_AZURE_TENANT_ID`, `_CLIENT_ID`, `_CLIENT_SECRET`, `_CLIENT_CERTIFICATE_PATH`,
 * `_CLIENT_CERTIFICATE_PASSWORD`, `_FEDERATED_TOKEN_FILE`, `_MANAGED_IDENTITY_CLIENT_ID`,
 * `_AUTHORITY_HOST`). The driver uses no Graph SDK, so there are no aliases.
 */
@Config(EMAIL_AZURE_CONFIG, { prefix: 'EMAIL_AZURE', onDemand: true })
export class EmailAzureConfig
  extends azureCredentials.fieldsOf(Object)
  implements EmailAzureOptions
{
  /** `EMAIL_AZURE_GRAPH_URL`: the address of Graph; `https://graph.microsoft.com/v1.0/` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  graphUrl: string | undefined;
  /** `EMAIL_AZURE_FROM`: the mailbox that sends the messages that give no sender. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `EMAIL_AZURE_SAVE_TO_SENT_ITEMS`: whether a copy goes to Sent Items; `false` when missing. */
  @Field('boolean | undefined')
  @Sealed()
  saveToSentItems: boolean | undefined;
  /** `EMAIL_AZURE_CONNECT_TIMEOUT_MS`: how long the first token may take at connect; 10 s when missing. */
  @Field('leyyo.core.Integer | undefined')
  connectTimeoutMs: number | undefined;
  /** `EMAIL_AZURE_CALL_TIMEOUT_MS`: how long one send or ping may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `EMAIL_AZURE_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `EMAIL_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `EMAIL_AZURE_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
