import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `EmailMailgunConfig`, its token in `.configure(...)`. */
export const EMAIL_MAILGUN_CONFIG = FQN.of('EmailMailgunConfig');

/** The address of Mailgun's API (its US region) when the options give none. */
export const EMAIL_MAILGUN_BASE_URL = 'https://api.mailgun.net';

/** The address of Mailgun's API in its EU region, for a domain that lives there. */
export const EMAIL_MAILGUN_EU_BASE_URL = 'https://api.eu.mailgun.net';

/**
 * The options of a Mailgun connection. Opening makes no call (a domain sending key may read
 * nothing else), so `connectTimeoutMs` is not used.
 */
export interface EmailMailgunOptions extends EmailOptions {
  /** The API key (a domain sending key is enough), sent as Basic `api:<apiKey>`. */
  readonly apiKey: string;
  /** The sending domain, `/v3/{domain}/messages`: `mg.velo.example`. */
  readonly domain: string;
  /**
   * The address of the API; `https://api.mailgun.net` when missing. A domain in the EU region
   * needs `https://api.eu.mailgun.net` (`EMAIL_MAILGUN_EU_BASE_URL`).
   */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a Mailgun connection, `EMAIL_MAILGUN_*`, read only when a connection uses it
 * (`.configure(EMAIL_MAILGUN_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(EMAIL_MAILGUN_CONFIG, { prefix: 'EMAIL_MAILGUN', onDemand: true })
export class EmailMailgunConfig implements EmailMailgunOptions {
  /** `EMAIL_MAILGUN_API_KEY`: the API key. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `EMAIL_MAILGUN_DOMAIN`: the sending domain. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  domain!: string;
  /** `EMAIL_MAILGUN_BASE_URL`: the address of the API; `https://api.mailgun.net` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `EMAIL_MAILGUN_FROM`: the sender of the messages that give none (an address of the domain). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `EMAIL_MAILGUN_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `EMAIL_MAILGUN_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `EMAIL_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `EMAIL_MAILGUN_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
