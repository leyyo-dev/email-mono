import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `EmailSparkpostConfig`, its token in `.configure(...)`. */
export const EMAIL_SPARKPOST_CONFIG = FQN.of('EmailSparkpostConfig');

/** The address of SparkPost's API (its US region) when the options give none. */
export const EMAIL_SPARKPOST_BASE_URL = 'https://api.sparkpost.com';

/** The address of SparkPost's API in its EU region, for an account there. */
export const EMAIL_SPARKPOST_EU_BASE_URL = 'https://api.eu.sparkpost.com';

/**
 * The options of a SparkPost connection. Opening makes no call (a sending-only key may read
 * nothing else), so `connectTimeoutMs` is not used.
 */
export interface EmailSparkpostOptions extends EmailOptions {
  /** The API key, sent as Basic `<apiKey>:` (SparkPost takes the key as the user). */
  readonly apiKey: string;
  /**
   * The address of the API; `https://api.sparkpost.com` when missing. An account in the EU region
   * needs `https://api.eu.sparkpost.com` (`EMAIL_SPARKPOST_EU_BASE_URL`).
   */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a SparkPost connection, `EMAIL_SPARKPOST_*`, read only when a connection uses it
 * (`.configure(EMAIL_SPARKPOST_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(EMAIL_SPARKPOST_CONFIG, { prefix: 'EMAIL_SPARKPOST', onDemand: true })
export class EmailSparkpostConfig implements EmailSparkpostOptions {
  /** `EMAIL_SPARKPOST_API_KEY`: the API key. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `EMAIL_SPARKPOST_BASE_URL`: the address of the API; `https://api.sparkpost.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `EMAIL_SPARKPOST_FROM`: the sender of the messages that give none (a verified sending domain). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `EMAIL_SPARKPOST_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `EMAIL_SPARKPOST_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `EMAIL_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `EMAIL_SPARKPOST_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
