import { Config, Field, Sealed, Secret } from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';

/** The FQN of `EmailAcsConfig`, its token in `.configure(...)`. */
export const EMAIL_ACS_CONFIG = 'leyyo.email.acs.EmailAcsConfig';

/** The version of the Email API when the options give none: its latest GA. */
export const EMAIL_ACS_API_VERSION = '2025-09-01';

/** The sign-in address of Entra ID when the options give none (the global cloud). */
export const EMAIL_ACS_LOGIN_URL = 'https://login.microsoftonline.com/';

/** The scope of the Entra ID token of Azure Communication Services. */
export const EMAIL_ACS_SCOPE = 'https://communication.azure.com/.default';

/**
 * The most bytes of attachments one message may carry, all files together: 7.5 MB. ACS takes a
 * request of at most 10 MB, and base64 makes the files a third larger.
 */
export const EMAIL_ACS_MAX_ATTACHMENT_BYTES = 7.5 * 1024 * 1024;

/** The most recipients of one message, `to`, `cc` and `bcc` together. */
export const EMAIL_ACS_MAX_RECIPIENTS = 50;

/**
 * The options of an Azure Communication Services Email connection: the connection string of the
 * resource (its access key, HMAC-SHA256), or its endpoint with an Entra ID application
 * (`tenantId`, `clientId`, `clientSecret`) that has a role on the resource.
 */
export interface EmailAcsOptions extends EmailOptions {
  /**
   * The connection string of the Communication Services resource,
   * `endpoint=https://<resource>.communication.azure.com/;accesskey=<key>`; without it, `endpoint`
   * and the Entra ID application.
   */
  readonly connectionString?: string | undefined;
  /** The endpoint of the resource, `https://<resource>.communication.azure.com`, with Entra ID. */
  readonly endpoint?: string | undefined;
  /** The tenant of the Entra ID application: its id or one of its domains. */
  readonly tenantId?: string | undefined;
  /** The application (client) id. */
  readonly clientId?: string | undefined;
  /** A client secret of the application. */
  readonly clientSecret?: string | undefined;
  /** The sign-in address of Entra ID; `https://login.microsoftonline.com/` when missing. */
  readonly loginUrl?: string | undefined;
  /** The version of the Email API; `2025-09-01` when missing. */
  readonly apiVersion?: string | undefined;
  /**
   * Whether open and click tracking is off for the messages (`userEngagementTrackingDisabled`),
   * when the resource has it on; the resource's setting when missing.
   */
  readonly userEngagementTrackingDisabled?: boolean | undefined;
}

/**
 * The config of an Azure Communication Services Email connection, `EMAIL_ACS_*`, read only when a
 * connection uses it (`.configure(EMAIL_ACS_CONFIG)`).
 */
@Config(EMAIL_ACS_CONFIG, { prefix: 'EMAIL_ACS', onDemand: true })
export class EmailAcsConfig implements EmailAcsOptions {
  /** `EMAIL_ACS_CONNECTION_STRING`: the connection string of the resource (its access key). */
  @Field('leyyo.core.PlainText | undefined') @Secret() @Sealed() connectionString:
    string | undefined;
  /** `EMAIL_ACS_ENDPOINT`: the endpoint of the resource, with Entra ID. */
  @Field('leyyo.core.PlainText | undefined') @Sealed() endpoint: string | undefined;
  /** `EMAIL_ACS_TENANT_ID`: the tenant of the Entra ID application. */
  @Field('leyyo.core.PlainText | undefined') @Sealed() tenantId: string | undefined;
  /** `EMAIL_ACS_CLIENT_ID`: the application (client) id. */
  @Field('leyyo.core.PlainText | undefined') @Sealed() clientId: string | undefined;
  /** `EMAIL_ACS_CLIENT_SECRET`: a client secret of the application. */
  @Field('leyyo.core.PlainText | undefined') @Secret() @Sealed() clientSecret: string | undefined;
  /** `EMAIL_ACS_LOGIN_URL`: the sign-in address of Entra ID; the global cloud's when missing. */
  @Field('leyyo.core.PlainText | undefined') @Sealed() loginUrl: string | undefined;
  /** `EMAIL_ACS_API_VERSION`: the version of the Email API; `2025-09-01` when missing. */
  @Field('leyyo.core.PlainText | undefined') @Sealed() apiVersion: string | undefined;
  /** `EMAIL_ACS_FROM`: the sender of the messages that give none (a sender of a linked domain). */
  @Field('leyyo.core.PlainText | undefined') from: string | undefined;
  /** `EMAIL_ACS_USER_ENGAGEMENT_TRACKING_DISABLED`: whether tracking is off for the messages. */
  @Field('boolean | undefined') userEngagementTrackingDisabled: boolean | undefined;
  /** `EMAIL_ACS_CONNECT_TIMEOUT_MS`: how long the first Entra ID token may take at connect; 10 s when missing. */
  @Field('leyyo.core.Integer | undefined') connectTimeoutMs: number | undefined;
  /** `EMAIL_ACS_CALL_TIMEOUT_MS`: how long one send or ping may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined') callTimeoutMs: number | undefined;
}
