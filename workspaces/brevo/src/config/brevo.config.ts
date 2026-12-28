import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `EmailBrevoConfig`, its token in `.configure(...)`. */
export const EMAIL_BREVO_CONFIG = FQN.of('EmailBrevoConfig');

/** The address of Brevo's API when the options give none. */
export const EMAIL_BREVO_BASE_URL = 'https://api.brevo.com';

/** The options of a Brevo connection. */
export interface EmailBrevoOptions extends EmailOptions {
  /** The API key, sent as `api-key`. */
  readonly apiKey: string;
  /** The address of the API; `https://api.brevo.com` when missing (a proxy, a test server). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a Brevo connection, `EMAIL_BREVO_*`, read only when a connection uses it
 * (`.configure(EMAIL_BREVO_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(EMAIL_BREVO_CONFIG, { prefix: 'EMAIL_BREVO', onDemand: true })
export class EmailBrevoConfig implements EmailBrevoOptions {
  /** `EMAIL_BREVO_API_KEY`: the API key. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `EMAIL_BREVO_BASE_URL`: the address of the API; `https://api.brevo.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `EMAIL_BREVO_FROM`: the sender of the messages that give none (a verified sender). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `EMAIL_BREVO_CONNECT_TIMEOUT_MS`: how long the check of the key at connect may take; 10 s when missing. */
  @Field('leyyo.core.Integer | undefined')
  connectTimeoutMs: number | undefined;
  /** `EMAIL_BREVO_CALL_TIMEOUT_MS`: how long one send or ping may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `EMAIL_BREVO_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `EMAIL_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `EMAIL_BREVO_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
