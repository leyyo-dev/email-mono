import {
  Config,
  Field,
  Sealed,
  Secret,
  TransportInsecureConfig,
  type TransportInsecure,
} from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `EmailSmtpConfig`, its token in `.configure(...)`. */
export const EMAIL_SMTP_CONFIG = FQN.of('EmailSmtpConfig');

/**
 * The options of an SMTP connection. The TLS objects (a CA, `rejectUnauthorized`), DKIM and the
 * other options of nodemailer go to `.native(...)`.
 */
export interface EmailSmtpOptions extends EmailOptions {
  /** The server's host name or address: `smtp.velo.example`. */
  readonly host: string;
  /** The port; `587` when missing (`465` is the usual port of `secure`). */
  readonly port?: number | undefined;
  /**
   * `true`: TLS from the first byte (implicit TLS, port 465). `false` (the default): plain at
   * first, upgraded with STARTTLS, which is required off loopback (nodemailer's `requireTLS`): a
   * server that cannot upgrade fails the open. On loopback the upgrade is taken when the server
   * offers it.
   * @see RFC 3207
   * @see RFC 8314
   */
  readonly secure?: boolean | undefined;
  /**
   * The exception from the transport policy of `@leyyo/core` (common-1660): off loopback the
   * connection needs verified TLS (implicit, or a STARTTLS that must succeed, with the certificate
   * checked) unless it has `insecure: { reason }`; then STARTTLS is taken only when the server
   * offers it. The reason is required in `staging` and `production`.
   */
  readonly insecure?: TransportInsecure | undefined;
  /** The user of SMTP AUTH; no authentication when missing. */
  readonly user?: string | undefined;
  /** The password of the user. */
  readonly password?: string | undefined;
  /** Keeps connections open and reuses them (nodemailer's pool); `true` when missing. */
  readonly pool?: boolean | undefined;
  /**
   * The header the tags of a message go into, joined with `, ` (`X-PM-Tag`, `X-Mailgun-Tag`, a
   * header the relay reads); the tags are dropped when missing, so they never reach the recipient.
   */
  readonly tagsHeader?: string | undefined;
}

/**
 * The config of an SMTP connection, `EMAIL_SMTP_*`, read only when a connection uses it
 * (`.configure(EMAIL_SMTP_CONFIG)`). nodemailer reads no environment variable, so there are no
 * aliases.
 */
@Config(EMAIL_SMTP_CONFIG, { prefix: 'EMAIL_SMTP', onDemand: true })
export class EmailSmtpConfig implements EmailSmtpOptions {
  /** `EMAIL_SMTP_HOST`: the server's host name or address. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  host!: string;
  /** `EMAIL_SMTP_PORT`: the port; `587` when missing. */
  @Field('leyyo.core.Integer | undefined')
  @Sealed()
  port: number | undefined;
  /** `EMAIL_SMTP_SECURE`: implicit TLS; STARTTLS otherwise, required off loopback. */
  @Field('boolean | undefined')
  @Sealed()
  secure: boolean | undefined;
  /** `EMAIL_SMTP_USER`: the user of SMTP AUTH; none when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  user: string | undefined;
  /** `EMAIL_SMTP_PASSWORD`: the password of the user. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  password: string | undefined;
  /** `EMAIL_SMTP_POOL`: keeps connections open and reuses them; `true` when missing. */
  @Field('boolean | undefined')
  @Sealed()
  pool: boolean | undefined;
  /** `EMAIL_SMTP_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
  /** `EMAIL_SMTP_FROM`: the sender of the messages that give none. */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `EMAIL_SMTP_TAGS_HEADER`: the header the tags go into; dropped when missing. */
  @Field('leyyo.core.PlainText | undefined')
  tagsHeader: string | undefined;
  /** `EMAIL_SMTP_CONNECT_TIMEOUT_MS`: how long connecting and the greeting may take; 10 s when missing. */
  @Field('leyyo.core.Integer | undefined')
  connectTimeoutMs: number | undefined;
  /** `EMAIL_SMTP_CALL_TIMEOUT_MS`: how long one send or ping may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `EMAIL_SMTP_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `EMAIL_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
}
