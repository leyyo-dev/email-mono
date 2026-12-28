import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `EmailCloudflareConfig`, its token in `.configure(...)`. */
export const EMAIL_CLOUDFLARE_CONFIG = FQN.of('EmailCloudflareConfig');

/** The address of Cloudflare's API v4 when the options give none. */
export const EMAIL_CLOUDFLARE_BASE_URL = 'https://api.cloudflare.com/client/v4/';

/** The most recipients of one message, `to`, `cc` and `bcc` together. */
export const EMAIL_CLOUDFLARE_MAX_RECIPIENTS = 50;

/**
 * The most bytes of attachments one message may carry, all files together: 18 MiB. Cloudflare
 * takes a message of at most 25 MiB, and base64 makes the files a third larger.
 */
export const EMAIL_CLOUDFLARE_MAX_ATTACHMENT_BYTES = 18 * 1024 * 1024;

/**
 * The options of a Cloudflare Email Service connection: an API token allowed to send e-mail and
 * the account of the sending domain. Opening makes no call, so `connectTimeoutMs` is not used.
 */
export interface EmailCloudflareOptions extends EmailOptions {
  /** The API token, sent as `Authorization: Bearer ...`. */
  readonly apiToken: string;
  /** The id of the Cloudflare account. */
  readonly accountId: string;
  /** The address of the API; `https://api.cloudflare.com/client/v4/` when missing (a test server). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a Cloudflare Email Service connection, `EMAIL_CLOUDFLARE_*`, read only when a
 * connection uses it (`.configure(EMAIL_CLOUDFLARE_CONFIG)`). The driver uses no SDK.
 */
@Config(EMAIL_CLOUDFLARE_CONFIG, { prefix: 'EMAIL_CLOUDFLARE', onDemand: true })
export class EmailCloudflareConfig implements EmailCloudflareOptions {
  /** `EMAIL_CLOUDFLARE_API_TOKEN`: the API token. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiToken!: string;
  /** `EMAIL_CLOUDFLARE_ACCOUNT_ID`: the id of the account. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  accountId!: string;
  /** `EMAIL_CLOUDFLARE_BASE_URL`: the address of the API; Cloudflare's when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `EMAIL_CLOUDFLARE_FROM`: the sender of the messages that give none (an onboarded domain). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `EMAIL_CLOUDFLARE_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `EMAIL_CLOUDFLARE_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `EMAIL_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `EMAIL_CLOUDFLARE_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
