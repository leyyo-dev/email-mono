import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `EmailScalewayConfig`, its token in `.configure(...)`. */
export const EMAIL_SCALEWAY_CONFIG = FQN.of('EmailScalewayConfig');

/** The address of Scaleway's APIs when the options give none. */
export const EMAIL_SCALEWAY_BASE_URL = 'https://api.scaleway.com';

/** The region of Transactional Email when the options give none: its only one. */
export const EMAIL_SCALEWAY_REGION = 'fr-par';

/**
 * The most bytes of attachments one message may carry, all files together: 1.5 MB. Scaleway takes
 * a message of at most 2 MB through its API, the files included, and base64 makes them larger.
 */
export const EMAIL_SCALEWAY_MAX_ATTACHMENT_BYTES = 1.5 * 1024 * 1024;

/**
 * The options of a Scaleway Transactional Email connection: the secret key of an API key allowed
 * to send in the project. Opening makes no call, so `connectTimeoutMs` is not used.
 */
export interface EmailScalewayOptions extends EmailOptions {
  /** The secret key of the API key, sent as `X-Auth-Token`. */
  readonly secretKey: string;
  /** The project of the domain (`project_id`). */
  readonly projectId: string;
  /** The region; `fr-par` when missing. */
  readonly region?: string | undefined;
  /** The address of the API; `https://api.scaleway.com` when missing (a test server). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a Scaleway Transactional Email connection, `EMAIL_SCALEWAY_*`, read only when a
 * connection uses it (`.configure(EMAIL_SCALEWAY_CONFIG)`). The driver uses no SDK, so `SCW_*`
 * are no aliases.
 */
@Config(EMAIL_SCALEWAY_CONFIG, { prefix: 'EMAIL_SCALEWAY', onDemand: true })
export class EmailScalewayConfig implements EmailScalewayOptions {
  /** `EMAIL_SCALEWAY_SECRET_KEY`: the secret key of the API key. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  secretKey!: string;
  /** `EMAIL_SCALEWAY_PROJECT_ID`: the project of the domain. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  projectId!: string;
  /** `EMAIL_SCALEWAY_REGION`: the region; `fr-par` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  region: string | undefined;
  /** `EMAIL_SCALEWAY_BASE_URL`: the address of the API; Scaleway's when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `EMAIL_SCALEWAY_FROM`: the sender of the messages that give none (a checked domain). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `EMAIL_SCALEWAY_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `EMAIL_SCALEWAY_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `EMAIL_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `EMAIL_SCALEWAY_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
