import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `EmailPostmarkConfig`, its token in `.configure(...)`. */
export const EMAIL_POSTMARK_CONFIG = FQN.of('EmailPostmarkConfig');

/** The address of Postmark's API when the options give none. */
export const EMAIL_POSTMARK_BASE_URL = 'https://api.postmarkapp.com';

/** The options of a Postmark connection. */
export interface EmailPostmarkOptions extends EmailOptions {
  /** The server token, sent as `X-Postmark-Server-Token`. */
  readonly serverToken: string;
  /** The message stream; Postmark's default transactional stream (`outbound`) when missing. */
  readonly messageStream?: string | undefined;
  /** The address of the API; `https://api.postmarkapp.com` when missing (a proxy, a test server). */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a Postmark connection, `EMAIL_POSTMARK_*`, read only when a connection uses it
 * (`.configure(EMAIL_POSTMARK_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(EMAIL_POSTMARK_CONFIG, { prefix: 'EMAIL_POSTMARK', onDemand: true })
export class EmailPostmarkConfig implements EmailPostmarkOptions {
  /** `EMAIL_POSTMARK_SERVER_TOKEN`: the server token. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  serverToken!: string;
  /** `EMAIL_POSTMARK_MESSAGE_STREAM`: the message stream; `outbound` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  messageStream: string | undefined;
  /** `EMAIL_POSTMARK_BASE_URL`: the address of the API; `https://api.postmarkapp.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `EMAIL_POSTMARK_FROM`: the sender of the messages that give none (a sender signature). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `EMAIL_POSTMARK_CONNECT_TIMEOUT_MS`: how long the check of the token at connect may take; 10 s when missing. */
  @Field('leyyo.core.Integer | undefined')
  connectTimeoutMs: number | undefined;
  /** `EMAIL_POSTMARK_CALL_TIMEOUT_MS`: how long one send or ping may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `EMAIL_POSTMARK_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `EMAIL_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `EMAIL_POSTMARK_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
