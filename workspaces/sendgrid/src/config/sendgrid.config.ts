import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `EmailSendgridConfig`, its token in `.configure(...)`. */
export const EMAIL_SENDGRID_CONFIG = FQN.of('EmailSendgridConfig');

/** The address of SendGrid's API when the options give none. */
export const EMAIL_SENDGRID_BASE_URL = 'https://api.sendgrid.com';

/** The options of a SendGrid connection. */
export interface EmailSendgridOptions extends EmailOptions {
  /** The API key, sent as `Authorization: Bearer ...`; it needs the `mail.send` scope. */
  readonly apiKey: string;
  /**
   * The address of the API; `https://api.sendgrid.com` when missing (`https://api.eu.sendgrid.com`
   * for an EU subuser, a proxy, a test server).
   */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a SendGrid connection, `EMAIL_SENDGRID_*`, read only when a connection uses it
 * (`.configure(EMAIL_SENDGRID_CONFIG)`). The driver uses no SDK, so `SENDGRID_API_KEY` is no alias.
 */
@Config(EMAIL_SENDGRID_CONFIG, { prefix: 'EMAIL_SENDGRID', onDemand: true })
export class EmailSendgridConfig implements EmailSendgridOptions {
  /** `EMAIL_SENDGRID_API_KEY`: the API key. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiKey!: string;
  /** `EMAIL_SENDGRID_BASE_URL`: the address of the API; `https://api.sendgrid.com` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `EMAIL_SENDGRID_FROM`: the sender of the messages that give none (a verified sender). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `EMAIL_SENDGRID_CONNECT_TIMEOUT_MS`: how long the check of the key at connect may take; 10 s when missing. */
  @Field('leyyo.core.Integer | undefined')
  connectTimeoutMs: number | undefined;
  /** `EMAIL_SENDGRID_CALL_TIMEOUT_MS`: how long one send or ping may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `EMAIL_SENDGRID_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `EMAIL_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `EMAIL_SENDGRID_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
