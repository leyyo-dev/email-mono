import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `EmailTencentConfig`, its token in `.configure(...)`. */
export const EMAIL_TENCENT_CONFIG = FQN.of('EmailTencentConfig');

/** The address of Tencent Cloud SES's API (the nearest access point) when the options give none. */
export const EMAIL_TENCENT_ENDPOINT = 'https://ses.tencentcloudapi.com';

/** The address of the API on the international site (Tencent Cloud International accounts). */
export const EMAIL_TENCENT_INTL_ENDPOINT = 'https://ses.intl.tencentcloudapi.com';

/**
 * The options of a Tencent Cloud SES connection: an API key (SecretId and SecretKey) of a CAM user
 * allowed `ses:SendEmail`, and the region of the sender domain. Opening makes no call;
 * `connectTimeoutMs` is not used (the client has one request limit, `callTimeoutMs`).
 */
export interface EmailTencentOptions extends EmailOptions {
  /** The SecretId of the API key. */
  readonly secretId: string;
  /** The SecretKey of the API key. */
  readonly secretKey: string;
  /** The region of the sender domain (`ap-singapore`, `ap-hongkong`, `ap-guangzhou`). */
  readonly region: string;
  /** The address of the API; `https://ses.tencentcloudapi.com` when missing (a test server). */
  readonly endpoint?: string | undefined;
  /**
   * `TriggerType`: `1` for triggered messages (verification codes, receipts), sent on the faster
   * channel; `0` (Tencent's default) for the others.
   */
  readonly triggerType?: number | undefined;
  /**
   * `Unsubscribe`: the language of the unsubscribe link Tencent adds, `0` for none; Tencent's
   * default when missing.
   */
  readonly unsubscribe?: string | undefined;
}

/**
 * The config of a Tencent Cloud SES connection, `EMAIL_TENCENT_*`, read only when a connection uses
 * it (`.configure(EMAIL_TENCENT_CONFIG)`).
 */
@Config(EMAIL_TENCENT_CONFIG, { prefix: 'EMAIL_TENCENT', onDemand: true })
export class EmailTencentConfig implements EmailTencentOptions {
  /** `EMAIL_TENCENT_SECRET_ID`: the SecretId of the API key. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  secretId!: string;
  /** `EMAIL_TENCENT_SECRET_KEY`: the SecretKey of the API key. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  secretKey!: string;
  /** `EMAIL_TENCENT_REGION`: the region of the sender domain. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  region!: string;
  /** `EMAIL_TENCENT_ENDPOINT`: the address of the API; the nearest access point when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  endpoint: string | undefined;
  /** `EMAIL_TENCENT_FROM`: the sender of the messages that give none (a verified sender address). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `EMAIL_TENCENT_TRIGGER_TYPE`: `1` for triggered messages, `0` for the others. */
  @Field('leyyo.core.Integer | undefined')
  triggerType: number | undefined;
  /** `EMAIL_TENCENT_UNSUBSCRIBE`: the language of the unsubscribe link, `0` for none. */
  @Field('leyyo.core.PlainText | undefined')
  unsubscribe: string | undefined;
  /** `EMAIL_TENCENT_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `EMAIL_TENCENT_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `EMAIL_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `EMAIL_TENCENT_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
