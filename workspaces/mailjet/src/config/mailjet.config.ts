import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `EmailMailjetConfig`, its token in `.configure(...)`. */
export const EMAIL_MAILJET_CONFIG = FQN.of('EmailMailjetConfig');

/** The address of Mailjet's API when the options give none. */
export const EMAIL_MAILJET_BASE_URL = 'https://api.mailjet.com';

/**
 * The options of a Mailjet connection. Opening makes no call, so `connectTimeoutMs` is not used.
 */
export interface EmailMailjetOptions extends EmailOptions {
  /** The API key, the user of Basic authentication. */
  readonly apiKey: string;
  /** The secret key, the password of Basic authentication. */
  readonly secretKey: string;
  /** The address of the API; `https://api.mailjet.com` when missing (a proxy, a test server). */
  readonly baseUrl?: string | undefined;
  /**
   * Sends `SandboxMode: true`: Mailjet checks the message and answers as for a send, but delivers
   * nothing. For tests against a real account.
   */
  readonly sandboxMode?: boolean | undefined;
}

/**
 * The config of a Mailjet connection, `EMAIL_MAILJET_*`, read only when a connection uses it
 * (`.configure(EMAIL_MAILJET_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(EMAIL_MAILJET_CONFIG, { prefix: 'EMAIL_MAILJET', onDemand: true })
export class EmailMailjetConfig implements EmailMailjetOptions {
  /** `EMAIL_MAILJET_API_KEY`: the API key. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `EMAIL_MAILJET_SECRET_KEY`: the secret key. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  secretKey!: string;
  /** `EMAIL_MAILJET_BASE_URL`: the address of the API; `https://api.mailjet.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `EMAIL_MAILJET_SANDBOX_MODE`: checks messages without delivering them; off when missing. */
  @Field('boolean | undefined')
  @Sealed()
  sandboxMode: boolean | undefined;
  /** `EMAIL_MAILJET_FROM`: the sender of the messages that give none (a validated sender). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `EMAIL_MAILJET_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `EMAIL_MAILJET_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `EMAIL_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `EMAIL_MAILJET_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
