import { DeveloperError, type HookSet, transportPolicy, type TransportTls } from '@leyyo/core';
import {
  EMAIL_CALL_TIMEOUT_MS,
  EmailAuthenticationError,
  EmailBase,
  EmailProviderError,
  EmailQuotaError,
  EmailRejectedError,
  EmailSetup,
  EmailTimeoutError,
  EmailUnavailableError,
  type EmailErrorClass,
  type EmailHook,
  type EmailSent,
  type EmailSettings,
  type WireAddress,
  type WireContentEmail,
  type WireEmail,
} from '@leyyo/email';
import type nodemailer from 'nodemailer';
import type {
  Address,
  NodemailerError,
  SendMailOptions,
  SMTPPoolOptions,
  SMTPSentMessageInfo,
  SMTPTransportOptions,
  Transporter,
} from 'nodemailer';
import { EmailSmtpConfig, type EmailSmtpOptions } from './config/smtp.config.ts';

/**
 * The library's own options of `.native(...)`: nodemailer's SMTP and pool options (`tls`, `dkim`,
 * `name`, `maxConnections`, `rateLimit`, `logger`, ...). The host, the port, TLS mode, the
 * credentials, the pool switch and the timeouts are the options'; given here, they are overridden
 * and the start warns.
 */
export type EmailSmtpNative = SMTPPoolOptions;

/** The transport of an SMTP connection, pooled or not. */
export type EmailSmtpTransport = Transporter<SMTPSentMessageInfo, SMTPTransportOptions>;

/** The setup of `EmailSmtp`: `.configure(...)`, `.native(...)` with nodemailer's options, `.attach()`. */
export class EmailSmtpSetup extends EmailSetup<
  EmailSmtp,
  EmailSmtpOptions,
  EmailSmtpOptions,
  EmailSmtpNative
> {}

/** The port when the options give none: the submission port (RFC 6409). */
const DEFAULT_PORT = 587;

/** How long connecting and the greeting may take when the options give no `connectTimeoutMs`. */
const CONNECT_TIMEOUT_MS = 10_000;

/** The keys of `.native(...)` the options set. */
const OWNED: readonly string[] = [
  'host',
  'port',
  'secure',
  'auth',
  'pool',
  'url',
  'service',
  'connectionTimeout',
  'greetingTimeout',
  'socketTimeout',
];

/** The replies of a refused login or a login the server asks for (RFC 4954). */
const AUTH_REPLIES: ReadonlySet<number> = new Set([530, 534, 535, 538]);

/** The words of a reply that refuses for a rate or a quota. */
const LIMIT_WORDS = /rate|quota|too many|throttl|limit exceeded/i;

/** A header field name (RFC 5322 3.6.8): printable ASCII without a colon. */
const HEADER_NAME = /^[!-9;-~]+$/;

/**
 * An SMTP server on nodemailer: `EmailSmtp.configure(EMAIL_SMTP_CONFIG)` reads `EMAIL_SMTP_*`,
 * `.configure({ host, user, password })` takes the options. Opening creates the transport and
 * checks it with nodemailer's `verify()` (connect, greeting, STARTTLS, login); nodemailer is
 * loaded then (its first send, or at start when it is eager). Pooled by default.
 * nodemailer cannot stop a message it is sending: at the end of `callTimeoutMs` the send fails
 * with `EmailTimeoutError` and the socket times out at the same limit (`socketTimeout`).
 */
export class EmailSmtp extends EmailBase<EmailSmtpTransport, EmailSmtpOptions> {
  private readonly _options: EmailSmtpNative;
  private _tagsHeader: string | undefined;

  /** The setup of an SMTP connection; `main` without a name. */
  static create(name?: string): EmailSmtpSetup {
    return new EmailSmtpSetup(
      name,
      (settings, n, library, hooks) => new EmailSmtp(n, settings, library, hooks),
      EmailSmtpConfig,
    );
  }

  protected constructor(
    name: string,
    settings: EmailSettings<EmailSmtpOptions, EmailSmtpOptions>,
    library: EmailSmtpNative | undefined,
    hooks: HookSet<EmailHook> | undefined,
  ) {
    super('smtp', name, settings, library, hooks);
    this._options = library ?? {};
    // Options given in code are checked at attach; a config section when it is read.
    if ('options' in settings) {
      this._checkTransport(settings.options);
    }
  }

  /**
   * The options of the config, checked by the transport policy when they are read.
   * @throws {DeveloperError} `leyyo.core.transport.refused`, `leyyo.core.transport.no-reason`.
   */
  protected override toOptions(values: EmailSmtpOptions): EmailSmtpOptions {
    this._checkTransport(values);
    return values;
  }

  /**
   * Creates the transport and verifies it within the connect limit; the options win over
   * `.native(...)`.
   * @throws {DeveloperError} `leyyo.email.smtp.wrong-tags-header`.
   */
  protected async open(): Promise<EmailSmtpTransport> {
    const options = this.resolved();
    this._tagsHeader = this._tagsHeaderOf(options.tagsHeader);
    this.warnOwned(this._options, OWNED);
    // Loaded on the first open: an application whose connection never opens never loads nodemailer.
    const { default: library } = await import('nodemailer');
    const transport = this._create(library, options);
    try {
      await transport.verify();
    } catch (e) {
      transport.close();
      throw e;
    }
    return transport;
  }

  protected disconnect(native: EmailSmtpTransport): Promise<void> {
    native.close();
    return Promise.resolve();
  }

  protected override async pingServer(native: EmailSmtpTransport): Promise<void> {
    await native.verify();
  }

  protected async deliver(
    native: EmailSmtpTransport,
    wire: WireEmail,
    signal: AbortSignal,
  ): Promise<EmailSent> {
    this.refuseTemplate(wire);
    signal.throwIfAborted();
    const info = await native.sendMail(this._messageOf(wire));
    return { messageId: info.messageId, accepted: [...info.accepted] };
  }

  /** It writes the message itself, so it sends the message's own `Message-ID`. */
  protected override readonly canSetMessageId: boolean = true;

  protected errorClassOf(e: unknown): EmailErrorClass | undefined {
    if (typeof e !== 'object' || e === null) {
      return undefined;
    }
    const { code, responseCode, response, timeoutType, originalCode } = e as NodemailerError;
    if (code === 'EAUTH' || (responseCode !== undefined && AUTH_REPLIES.has(responseCode))) {
      return EmailAuthenticationError;
    }
    if (code === 'ETIMEDOUT') {
      // A server that never connected or never greeted cannot be reached; a silent socket after
      // that is one slow call.
      return timeoutType === 'SOCKET_TIMEOUT' || timeoutType === undefined
        ? EmailTimeoutError
        : EmailUnavailableError;
    }
    return typeof responseCode === 'number'
      ? this._classOfReply(responseCode, response ?? '')
      : this._classOfCode(code, originalCode);
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    if (typeof e !== 'object' || e === null) {
      return undefined;
    }
    // The server's reply code (`550`), else nodemailer's code (`EENVELOPE`).
    const { code, responseCode } = e as NodemailerError;
    return typeof responseCode === 'number' ? String(responseCode) : code;
  }

  /** The class of nodemailer's code of an error without an SMTP reply. */
  private _classOfCode(
    code: string | undefined,
    originalCode: string | undefined,
  ): EmailErrorClass | undefined {
    if (
      code === 'ECONNECTION' ||
      code === 'ESOCKET' ||
      code === 'EDNS' ||
      this.isNetworkCode(code) ||
      this.isNetworkCode(originalCode)
    ) {
      return EmailUnavailableError;
    }
    return code === 'EENVELOPE' ? EmailRejectedError : undefined;
  }

  /** The transport of the options, over `.native(...)`. */
  private _create(library: typeof nodemailer, options: EmailSmtpOptions): EmailSmtpTransport {
    const { host, port, secure, user, password, pool, connectTimeoutMs, callTimeoutMs } = options;
    const connectMs = connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
    const callMs = callTimeoutMs ?? EMAIL_CALL_TIMEOUT_MS;
    const given: SMTPPoolOptions = {
      // A message whose connection closed while it was sent may have been delivered: sending it
      // again is the caller's choice (no retries, docs/design.md); `.native(...)` may allow it.
      maxRequeues: 0,
      ...this._options,
      host,
      port: port ?? DEFAULT_PORT,
      secure: secure ?? false,
      requireTLS: this._transportOf(options).requireTls,
      ...(user === undefined ? {} : { auth: { user, pass: password ?? '' } }),
      // 0 leaves nodemailer's own limits (2 minutes to connect, 30 s to greet, 10 minutes idle).
      ...(connectMs === 0 ? {} : { connectionTimeout: connectMs, greetingTimeout: connectMs }),
      ...(callMs === 0 ? {} : { socketTimeout: callMs }),
    };
    return pool === false
      ? library.createTransport({ ...given, pool: false })
      : library.createTransport({ ...given, pool: true });
  }

  /**
   * Reports the connection to the transport policy of `@leyyo/core` (common-1660): off loopback
   * it needs implicit TLS or a required STARTTLS with the certificate verified, unless it has an
   * exception (`insecure`).
   * @throws {DeveloperError} `leyyo.core.transport.refused`, `leyyo.core.transport.no-reason`.
   * @see RFC 8314
   */
  private _checkTransport(options: EmailSmtpOptions): void {
    const { tls } = this._transportOf(options);
    transportPolicy.check({
      kind: 'smtp',
      name: this.name,
      address: `${options.host}:${String(options.port ?? DEFAULT_PORT)}`,
      tls,
      hasCredentials: options.user !== undefined,
      insecure: options.insecure,
      setting: 'EMAIL_SMTP_SECURE, the tls of .native(...), or EMAIL_SMTP_INSECURE_REASON',
    });
  }

  /**
   * How the connection is protected, after `.native(...)`: STARTTLS is required off loopback
   * unless `.native({ requireTLS })` or an exception says otherwise; on loopback it is taken when
   * the server offers it.
   */
  private _transportOf(options: EmailSmtpOptions): {
    readonly tls: TransportTls;
    readonly requireTls: boolean;
  } {
    const own = this._options;
    const isException = options.insecure?.reason !== undefined;
    const requireTls =
      own.requireTLS ?? (!transportPolicy.isLoopback(options.host) && !isException);
    const isChecked = own.tls?.rejectUnauthorized !== false;
    const tls: TransportTls =
      options.secure === true || (requireTls && own.ignoreTLS !== true)
        ? isChecked
          ? 'verified'
          : 'unverified'
        : own.ignoreTLS === true
          ? 'none'
          : 'opportunistic';
    return { tls, requireTls };
  }

  /** The nodemailer message of a checked message; the envelope is its recipients, bcc included. */
  private _messageOf(wire: WireContentEmail): SendMailOptions {
    const tags = this._tagsHeader;
    const headers: Record<string, string> = {
      ...(tags === undefined || wire.tags.length === 0 ? {} : { [tags]: wire.tags.join(', ') }),
      ...wire.headers,
    };
    return {
      from: this._addressOf(wire.from),
      to: wire.to.map((a) => this._addressOf(a)),
      cc: wire.cc.map((a) => this._addressOf(a)),
      bcc: wire.bcc.map((a) => this._addressOf(a)),
      ...(wire.replyTo === undefined ? {} : { replyTo: this._addressOf(wire.replyTo) }),
      envelope: { from: wire.from.address, to: [...wire.recipients] },
      subject: wire.subject,
      ...(wire.messageId === undefined ? {} : { messageId: wire.messageId }),
      ...(wire.text === undefined ? {} : { text: wire.text }),
      ...(wire.html === undefined ? {} : { html: wire.html }),
      attachments: wire.attachments.map((a) => ({
        filename: a.filename,
        content: Buffer.from(a.content.buffer, a.content.byteOffset, a.content.byteLength),
        ...(a.contentType === undefined ? {} : { contentType: a.contentType }),
        ...(a.contentId === undefined ? {} : { cid: a.contentId }),
      })),
      headers,
    };
  }

  /** A mailbox for nodemailer, which encodes a name that is not ASCII (RFC 2047). */
  private _addressOf(address: WireAddress): Address | string {
    return address.name === undefined
      ? address.address
      : { name: address.name, address: address.address };
  }

  /** The class of an SMTP reply code (RFC 5321 4.2, RFC 3463 for the words of a limit). */
  private _classOfReply(code: number, response: string): EmailErrorClass {
    if (code === 552 || (code >= 400 && code < 600 && LIMIT_WORDS.test(response))) {
      return EmailQuotaError;
    }
    if (code >= 400 && code < 500) {
      return EmailUnavailableError;
    }
    return code >= 550 && code < 600 ? EmailRejectedError : EmailProviderError;
  }

  /**
   * The tags header of the options, checked.
   * @throws {DeveloperError} `leyyo.email.smtp.wrong-tags-header`.
   */
  private _tagsHeaderOf(given: string | undefined): string | undefined {
    if (given === undefined || given === '') {
      return undefined;
    }
    if (!HEADER_NAME.test(given)) {
      throw new DeveloperError(
        'leyyo.email.smtp.wrong-tags-header',
        'The tags header of an SMTP connection is no header name',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'tagsHeader names the header the tags of a message go into; a header name is printable ASCII without spaces or a colon.',
          fix: "Give a header name the relay reads, e.g. tagsHeader: 'X-PM-Tag' or 'X-Mailgun-Tag', or leave it out to drop the tags.",
        },
      );
    }
    return given;
  }
}
