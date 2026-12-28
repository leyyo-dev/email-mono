import { Config, Field, Sealed, TransportInsecureConfig } from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';
import { awsCredentials, type AwsCredentialsOptions } from '@leyyo/cloud-aws';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `EmailSesConfig`, its token in `.configure(...)`. */
export const EMAIL_SES_CONFIG = FQN.of('EmailSesConfig');

/**
 * The options of an Amazon SES connection: the region and the credentials of `@leyyo/cloud-aws`
 * (keys, profile, role, web identity; the SDK's default chain without them) and those of SES.
 * Opening makes no call (a sending-only IAM policy may allow nothing else); `connectTimeoutMs`
 * limits the connect of every request.
 */
export interface EmailSesOptions extends EmailOptions, AwsCredentialsOptions {
  /** The address of the API instead of the region's (a VPC endpoint, a test server). */
  readonly endpoint?: string | undefined;
  /** The configuration set every message is sent with (event publishing, a dedicated IP pool). */
  readonly configurationSetName?: string | undefined;
}

/**
 * The config of an Amazon SES connection, `EMAIL_SES_*`, read only when a connection uses it
 * (`.configure(EMAIL_SES_CONFIG)`). The credential fields come from `@leyyo/cloud-aws`
 * (`EMAIL_SES_REGION` or `AWS_REGION`, `_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY`, `_SESSION_TOKEN`,
 * `_PROFILE`, `_ROLE_ARN`, `_ROLE_SESSION_NAME`, `_EXTERNAL_ID`, `_WEB_IDENTITY_TOKEN_FILE`);
 * without a source the SDK's credential chain reads `AWS_*` itself.
 */
@Config(EMAIL_SES_CONFIG, { prefix: 'EMAIL_SES', onDemand: true })
export class EmailSesConfig extends awsCredentials.fieldsOf(Object) implements EmailSesOptions {
  /** `EMAIL_SES_ENDPOINT`: the address of the API instead of the region's. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  endpoint: string | undefined;
  /** `EMAIL_SES_CONFIGURATION_SET_NAME`: the configuration set of every message. */
  @Field('leyyo.core.PlainText | undefined')
  configurationSetName: string | undefined;
  /** `EMAIL_SES_FROM`: the sender of the messages that give none (a verified identity). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `EMAIL_SES_CONNECT_TIMEOUT_MS`: how long connecting may take; 10 s when missing. */
  @Field('leyyo.core.Integer | undefined')
  connectTimeoutMs: number | undefined;
  /** `EMAIL_SES_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `EMAIL_SES_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `EMAIL_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `EMAIL_SES_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
