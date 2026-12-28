import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `EmailAlibabaConfig`, its token in `.configure(...)`. */
export const EMAIL_ALIBABA_CONFIG = FQN.of('EmailAlibabaConfig');

/** The address of DirectMail's API in China (Hangzhou), when the options give none. */
export const EMAIL_ALIBABA_BASE_URL = 'https://dm.aliyuncs.com/';

/** The address of DirectMail's API in Singapore (`ap-southeast-1`). */
export const EMAIL_ALIBABA_SINGAPORE_BASE_URL = 'https://dm.ap-southeast-1.aliyuncs.com/';

/** The address of DirectMail's API in Germany, Frankfurt (`eu-central-1`). */
export const EMAIL_ALIBABA_FRANKFURT_BASE_URL = 'https://dm.eu-central-1.aliyuncs.com/';

/**
 * The options of an Alibaba Cloud DirectMail connection: an AccessKey pair of a RAM user allowed
 * `dm:SingleSendMail`, and the address of the region the sender addresses are configured in.
 * Opening makes no call (a key allowed only to send may read nothing else), so `connectTimeoutMs`
 * is not used.
 */
export interface EmailAlibabaOptions extends EmailOptions {
  /** The AccessKey id. */
  readonly accessKeyId: string;
  /** The AccessKey secret. */
  readonly accessKeySecret: string;
  /**
   * The address of the region's API, `https://dm.aliyuncs.com/` (Hangzhou) when missing; the
   * package exports Singapore's and Frankfurt's. Sender addresses live in one region only.
   */
  readonly baseUrl?: string | undefined;
  /** Whether DirectMail tracks opens and clicks (`ClickTrace`); its default (off) when missing. */
  readonly clickTrace?: boolean | undefined;
  /** The dedicated IP pool messages go out through (`IpPoolId`); the shared pool when missing. */
  readonly ipPoolId?: string | undefined;
  /** `UnSubscribeLinkType`: `disabled` or `default`; DirectMail's default when missing. */
  readonly unsubscribeLinkType?: string | undefined;
  /**
   * `UnSubscribeFilterLevel`: `disabled`, `default`, `mailfrom`, `mailfrom_domain` or `edm_id`;
   * DirectMail's default when missing.
   */
  readonly unsubscribeFilterLevel?: string | undefined;
}

/**
 * The config of an Alibaba Cloud DirectMail connection, `EMAIL_ALIBABA_*`, read only when a
 * connection uses it (`.configure(EMAIL_ALIBABA_CONFIG)`). The driver uses no SDK; the address
 * names the region (signature V3 has no `RegionId`).
 */
@Config(EMAIL_ALIBABA_CONFIG, { prefix: 'EMAIL_ALIBABA', onDemand: true })
export class EmailAlibabaConfig implements EmailAlibabaOptions {
  /** `EMAIL_ALIBABA_ACCESS_KEY_ID`: the AccessKey id. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  accessKeyId!: string;
  /** `EMAIL_ALIBABA_ACCESS_KEY_SECRET`: the AccessKey secret. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  accessKeySecret!: string;
  /** `EMAIL_ALIBABA_BASE_URL`: the address of the region's API; Hangzhou's when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `EMAIL_ALIBABA_FROM`: the sender address configured in DirectMail, for the messages that give none. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `EMAIL_ALIBABA_CLICK_TRACE`: whether opens and clicks are tracked. */
  @Field('boolean | undefined')
  clickTrace: boolean | undefined;
  /** `EMAIL_ALIBABA_IP_POOL_ID`: the dedicated IP pool. */
  @Field('leyyo.core.PlainText | undefined')
  ipPoolId: string | undefined;
  /** `EMAIL_ALIBABA_UNSUBSCRIBE_LINK_TYPE`: `disabled` or `default`. */
  @Field('leyyo.core.PlainText | undefined')
  unsubscribeLinkType: string | undefined;
  /** `EMAIL_ALIBABA_UNSUBSCRIBE_FILTER_LEVEL`: the scope of the unsubscribe filter. */
  @Field('leyyo.core.PlainText | undefined')
  unsubscribeFilterLevel: string | undefined;
  /** `EMAIL_ALIBABA_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `EMAIL_ALIBABA_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `EMAIL_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `EMAIL_ALIBABA_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
