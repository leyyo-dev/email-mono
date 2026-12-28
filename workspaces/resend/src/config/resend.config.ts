import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `EmailResendConfig`, its token in `.configure(...)`. */
export const EMAIL_RESEND_CONFIG = FQN.of('EmailResendConfig');

/** The address of Resend's API when the options give none. */
export const EMAIL_RESEND_BASE_URL = 'https://api.resend.com';

/**
 * The options of a Resend connection. Opening makes no call (a sending-only key may read nothing
 * else), so `connectTimeoutMs` is not used.
 */
export interface EmailResendOptions extends EmailOptions {
  /** The API key, sent as `Authorization: Bearer ...`; a sending-only key is enough. */
  readonly apiKey: string;
  /** The address of the API; `https://api.resend.com` when missing (a proxy, a test server). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a Resend connection, `EMAIL_RESEND_*`, read only when a connection uses it
 * (`.configure(EMAIL_RESEND_CONFIG)`). The driver uses no SDK, so `RESEND_API_KEY` is no alias.
 */
@Config(EMAIL_RESEND_CONFIG, { prefix: 'EMAIL_RESEND', onDemand: true })
export class EmailResendConfig implements EmailResendOptions {
  /** `EMAIL_RESEND_API_KEY`: the API key. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `EMAIL_RESEND_BASE_URL`: the address of the API; `https://api.resend.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `EMAIL_RESEND_FROM`: the sender of the messages that give none (a verified domain). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `EMAIL_RESEND_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `EMAIL_RESEND_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `EMAIL_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `EMAIL_RESEND_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
