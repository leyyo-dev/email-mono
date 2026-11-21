import { Config, Field, Sealed, Secret } from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';

/** The FQN of `EmailSesConfig`, its token in `.configure(...)`. */
export const EMAIL_SES_CONFIG = 'leyyo.email.ses.EmailSesConfig';

/**
 * The options of an Amazon SES connection. Opening makes no call (a sending-only IAM policy may
 * allow nothing else); `connectTimeoutMs` limits the connect of every request.
 */
export interface EmailSesOptions extends EmailOptions {
  /** The AWS region of the SES account (`eu-west-1`); the SDK's own lookup (`AWS_REGION`) when missing. */
  readonly region?: string | undefined;
  /** The access key; the SDK's default credential chain (environment, profile, role) when missing. */
  readonly accessKeyId?: string | undefined;
  /** The secret of the access key; required with `accessKeyId`. */
  readonly secretAccessKey?: string | undefined;
  /** The session token of temporary credentials. */
  readonly sessionToken?: string | undefined;
  /** The address of the API instead of the region's (a VPC endpoint, a test server). */
  readonly endpoint?: string | undefined;
  /** The configuration set every message is sent with (event publishing, a dedicated IP pool). */
  readonly configurationSetName?: string | undefined;
}

/**
 * The config of an Amazon SES connection, `EMAIL_SES_*`, read only when a connection uses it
 * (`.configure(EMAIL_SES_CONFIG)`). Without keys the SDK's credential chain reads `AWS_*` itself.
 */
@Config(EMAIL_SES_CONFIG, { prefix: 'EMAIL_SES', onDemand: true })
export class EmailSesConfig implements EmailSesOptions {
  /** `EMAIL_SES_REGION`: the AWS region; the SDK's own lookup when missing. */
  @Field('leyyo.core.PlainText | undefined') @Sealed() region: string | undefined;
  /** `EMAIL_SES_ACCESS_KEY_ID`: the access key; the default credential chain when missing. */
  @Field('leyyo.core.PlainText | undefined') @Secret() @Sealed() accessKeyId: string | undefined;
  /** `EMAIL_SES_SECRET_ACCESS_KEY`: the secret of the access key. */
  @Field('leyyo.core.PlainText | undefined') @Secret() @Sealed() secretAccessKey:
    string | undefined;
  /** `EMAIL_SES_SESSION_TOKEN`: the session token of temporary credentials. */
  @Field('leyyo.core.PlainText | undefined') @Secret() @Sealed() sessionToken: string | undefined;
  /** `EMAIL_SES_ENDPOINT`: the address of the API instead of the region's. */
  @Field('leyyo.core.PlainText | undefined') @Sealed() endpoint: string | undefined;
  /** `EMAIL_SES_CONFIGURATION_SET_NAME`: the configuration set of every message. */
  @Field('leyyo.core.PlainText | undefined') configurationSetName: string | undefined;
  /** `EMAIL_SES_FROM`: the sender of the messages that give none (a verified identity). */
  @Field('leyyo.core.PlainText | undefined') from: string | undefined;
  /** `EMAIL_SES_CONNECT_TIMEOUT_MS`: how long connecting may take; 10 s when missing. */
  @Field('leyyo.core.Integer | undefined') connectTimeoutMs: number | undefined;
  /** `EMAIL_SES_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined') callTimeoutMs: number | undefined;
}
