import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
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
  type EmailRecipient,
  type EmailSent,
  type EmailSettings,
  type WireAddress,
  type WireContentEmail,
  type WireEmail,
} from '@leyyo/email';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import MailComposer from 'nodemailer/lib/mail-composer';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import {
  EMAIL_GMAIL_API_URL,
  EMAIL_GMAIL_SCOPE,
  EMAIL_GMAIL_TOKEN_URL,
  EmailGmailConfig,
  type EmailGmailOptions,
} from './config/gmail.config.ts';

/** The setup of `EmailGmail`: `.configure(...)`, `.attach()`. */
export class EmailGmailSetup extends EmailSetup<EmailGmail, EmailGmailOptions> {}

/** An access token of one mailbox, and when it is renewed. */
interface GmailToken {
  readonly value: string;
  /** Epoch milliseconds: a minute before it expires. */
  readonly renewAt: number;
}

/** Google's answer of the token endpoint. */
interface TokenAnswer {
  readonly access_token?: unknown;
  readonly expires_in?: unknown;
}

/** The part of Gmail's `Message` the driver reads. */
interface GmailMessage {
  readonly id?: unknown;
}

/** How long the first token may take at connect when the options give none. */
const CONNECT_TIMEOUT_MS = 10_000;

/** How long a token lives when Google's answer does not say: an hour. */
const TOKEN_LIFE_S = 3600;

/** How long before it expires a token is renewed. */
const RENEW_BEFORE_MS = 60_000;

/** The grant of a self-signed JWT (RFC 7523). */
const JWT_BEARER = 'urn:ietf:params:oauth:grant-type:jwt-bearer';

/** The `reason` of Gmail's errors (`error.errors[].reason`), first; it says more than the status. */
const REASONS: Readonly<Record<string, EmailErrorClass>> = {
  authError: EmailAuthenticationError,
  insufficientPermissions: EmailAuthenticationError,
  domainPolicy: EmailAuthenticationError,
  accessNotConfigured: EmailAuthenticationError,
  forbidden: EmailAuthenticationError,
  rateLimitExceeded: EmailQuotaError,
  userRateLimitExceeded: EmailQuotaError,
  dailyLimitExceeded: EmailQuotaError,
  quotaExceeded: EmailQuotaError,
  failedPrecondition: EmailRejectedError,
  invalidArgument: EmailRejectedError,
  badRequest: EmailRejectedError,
  invalid: EmailRejectedError,
};

/** The `status` of Google's errors (`error.status`), after the reason. */
const STATUSES: Readonly<Record<string, EmailErrorClass>> = {
  UNAUTHENTICATED: EmailAuthenticationError,
  PERMISSION_DENIED: EmailAuthenticationError,
  RESOURCE_EXHAUSTED: EmailQuotaError,
  INVALID_ARGUMENT: EmailRejectedError,
  FAILED_PRECONDITION: EmailRejectedError,
  UNAVAILABLE: EmailUnavailableError,
  DEADLINE_EXCEEDED: EmailTimeoutError,
};

/**
 * Google Workspace over the Gmail API (`POST users/{mailbox}/messages/send` with the message as
 * base64url MIME in `raw`), through `HttpClient` of `@leyyo/http`, without Google's SDK. A
 * service account with domain-wide delegation acts as the sending mailbox: the driver signs a JWT
 * (RS256, `sub` the mailbox, scope `gmail.send`) with `node:crypto` and exchanges it at Google's
 * token endpoint, one token per mailbox, kept until a minute before it expires.
 * `EmailGmail.configure(EMAIL_GMAIL_CONFIG)` reads `EMAIL_GMAIL_*`,
 * `.configure({ clientEmail, privateKey, from })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * The sender of a message is the mailbox the token is taken for: a message with its own `from` is
 * sent from that mailbox of the domain. The MIME is written by nodemailer's `MailComposer`, the
 * `Bcc` header kept (Gmail sends to it and removes it). Gmail has no tags; they are dropped.
 */
export class EmailGmail extends EmailBase<HttpClient, EmailGmailOptions> {
  /** The mailbox of the send on its way, for the token provider of the client. */
  private readonly _mailbox = new AsyncLocalStorage<string>();
  private readonly _tokens = new Map<string, GmailToken>();
  /** The token requests on their way: concurrent sends of a mailbox share one. */
  private readonly _pending = new Map<string, Promise<GmailToken>>();
  private _key: KeyObject | undefined;
  private _tokenClient: HttpClient | undefined;
  /** The address of the options' `from`: the mailbox of a call outside a send. */
  private _defaultMailbox: string | undefined;

  /** The setup of a Google Workspace connection; `main` without a name. */
  static create(name?: string): EmailGmailSetup {
    return new EmailGmailSetup(
      name,
      (settings, n, _library, hooks) => new EmailGmail(n, settings, hooks),
      EmailGmailConfig,
    );
  }

  protected constructor(
    name: string,
    settings: EmailSettings<EmailGmailOptions, EmailGmailOptions>,
    hooks: HookSet<EmailHook> | undefined,
  ) {
    super('gmail', name, settings, undefined, hooks);
  }

  /**
   * Reads the key, creates the clients of the token endpoint and of Gmail, and takes the token of
   * the options' `from` within the connect limit (a wrong key, a missing delegation or an unknown
   * mailbox stops the start).
   * @throws {DeveloperError} `leyyo.email.gmail.invalid-private-key`.
   */
  protected async open(): Promise<HttpClient> {
    const options = this.resolved();
    this._key = this._keyOf(options.privateKey);
    const timeoutMs = options.callTimeoutMs ?? EMAIL_CALL_TIMEOUT_MS;
    const limit = timeoutMs === 0 ? {} : { timeoutMs };
    // Third parties: no correlation id, no baggage.
    this._tokenClient = new HttpClient({
      name: 'gmail-token',
      baseUrl: options.tokenUrl ?? EMAIL_GMAIL_TOKEN_URL,
      shouldSendCorrelationId: false,
      shouldPropagate: false,
      shouldSendToken: false,
      ...limit,
    });
    const client = new HttpClient({
      name: 'gmail',
      baseUrl: options.apiUrl ?? EMAIL_GMAIL_API_URL,
      shouldSendCorrelationId: false,
      shouldPropagate: false,
      shouldSendToken: true,
      tokenProvider: () => this._tokenOfCurrent(),
      ...limit,
    });
    this._defaultMailbox = this._addressOf(options.from);
    if (this._defaultMailbox !== undefined) {
      await this._limited(
        this._tokenOf(this._defaultMailbox),
        options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS,
      );
    }
    return client;
  }

  protected disconnect(): Promise<void> {
    // The clients hold no connection of their own; the next open takes new tokens.
    this._tokens.clear();
    this._pending.clear();
    this._tokenClient = undefined;
    return Promise.resolve();
  }

  protected override async pingServer(_native: HttpClient, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    // The kept token of the default mailbox, or a new one when it is due: Gmail has no call a
    // gmail.send token may make besides sending.
    if (this._defaultMailbox !== undefined) {
      await this._tokenOf(this._defaultMailbox);
    }
  }

  protected async deliver(
    native: HttpClient,
    wire: WireEmail,
    signal: AbortSignal,
  ): Promise<EmailSent> {
    this.refuseTemplate(wire);
    const raw = await this._mimeOf(wire);
    const mailbox = wire.from.address;
    const path = `users/${encodeURIComponent(mailbox).replace('%40', '@')}/messages/send`;
    // The token provider of the client takes the token of this mailbox.
    const { body } = await this._mailbox.run(mailbox, () =>
      native.post<GmailMessage | undefined>(
        path,
        { raw: raw.toString('base64url') },
        { signal, retry: false },
      ),
    );
    const id = body?.id;
    if (typeof id !== 'string' || id === '') {
      throw new EmailProviderError({ connection: this.name, op: 'send' });
    }
    return { messageId: id, accepted: wire.recipients };
  }

  protected errorClassOf(e: unknown): EmailErrorClass | undefined {
    // The signal of the send ran out, or the client's own limit.
    if (e instanceof HttpClientTimeoutError || e instanceof HttpClientCanceledError) {
      return EmailTimeoutError;
    }
    if (e instanceof HttpClientNetworkError) {
      return EmailUnavailableError;
    }
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    const { reason, status: name } = this._errorOf(e.sensitive['body']);
    const known = REASONS[reason ?? ''] ?? STATUSES[name ?? ''];
    if (known !== undefined) {
      return known;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /**
   * The private key of the service account.
   * @throws {DeveloperError} `leyyo.email.gmail.invalid-private-key`.
   */
  private _keyOf(pem: string): KeyObject {
    try {
      // An environment variable holds the line breaks of the key file as `\n`.
      return createPrivateKey(pem.replace(/\\n/g, '\n'));
    } catch (e) {
      throw new DeveloperError(
        'leyyo.email.gmail.invalid-private-key',
        'The private key of a Gmail e-mail connection is no PEM private key',
        {
          connection: this.name,
          hint: 'The key signs the JWT the service account takes its tokens with; it is private_key of the key file of the service account (-----BEGIN PRIVATE KEY----- ...).',
          fix: 'Give private_key of the JSON key file: EMAIL_GMAIL_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\\n...\\n-----END PRIVATE KEY-----\\n".',
          // OpenSSL's reason, without the key.
          reason: e instanceof Error ? e.message : String(e),
        },
      );
    }
  }

  /** The address of a sender of the options: the base checked it when the connection opened. */
  private _addressOf(from: EmailRecipient | undefined): string | undefined {
    if (from === undefined) {
      return undefined;
    }
    const given =
      typeof from === 'string' ? (/<([^<>]*)>\s*$/.exec(from)?.[1] ?? from) : from.address;
    const address = given.trim();
    const at = address.lastIndexOf('@');
    return `${address.slice(0, at)}@${address.slice(at + 1).toLowerCase()}`;
  }

  /**
   * The token of the mailbox of the send on its way, else of the options' `from`.
   * @throws {DeveloperError} `leyyo.email.gmail.no-mailbox` for a call of the client outside a send
   * without a `from`.
   */
  private _tokenOfCurrent(): Promise<string> {
    const mailbox = this._mailbox.getStore() ?? this._defaultMailbox;
    if (mailbox === undefined) {
      throw new DeveloperError(
        'leyyo.email.gmail.no-mailbox',
        'A call of the Gmail client outside a send needs the from of the connection',
        {
          connection: this.name,
          hint: 'The token of the service account is taken for one mailbox (the sub of its JWT): the sender of the message, else the from of the options.',
          fix: 'Give the connection a from (EMAIL_GMAIL_FROM), or send through connection.send(...).',
        },
      );
    }
    return this._tokenOf(mailbox);
  }

  /** The token of a mailbox: the kept one, else a new one; one request at a time per mailbox. */
  private async _tokenOf(mailbox: string): Promise<string> {
    const kept = this._tokens.get(mailbox);
    if (kept !== undefined && kept.renewAt > Date.now()) {
      return kept.value;
    }
    let pending = this._pending.get(mailbox);
    if (pending === undefined) {
      pending = this._requestToken(mailbox).finally(() => this._pending.delete(mailbox));
      this._pending.set(mailbox, pending);
    }
    const token = await pending;
    this._tokens.set(mailbox, token);
    return token.value;
  }

  /**
   * Signs a JWT for the mailbox and exchanges it at the token endpoint.
   * @throws {EmailAuthenticationError} when Google refuses it (`invalid_grant`, `unauthorized_client`,
   * `access_denied`); {EmailProviderError} for an answer without a token.
   * @see RFC 7523
   */
  private async _requestToken(mailbox: string): Promise<GmailToken> {
    const client = this._tokenClient;
    const key = this._key;
    if (client === undefined || key === undefined) {
      throw new EmailUnavailableError({ connection: this.name, op: 'token' });
    }
    const options = this.resolved();
    const issuedAt = Math.floor(Date.now() / 1000);
    const header = this._base64Json({ alg: 'RS256', typ: 'JWT' });
    const claims = this._base64Json({
      iss: options.clientEmail,
      sub: mailbox,
      scope: EMAIL_GMAIL_SCOPE,
      aud: options.tokenUrl ?? EMAIL_GMAIL_TOKEN_URL,
      iat: issuedAt,
      exp: issuedAt + TOKEN_LIFE_S,
    });
    const signature = sign('RSA-SHA256', Buffer.from(`${header}.${claims}`), key).toString(
      'base64url',
    );
    const form = new URLSearchParams({
      grant_type: JWT_BEARER,
      assertion: `${header}.${claims}.${signature}`,
    });
    let answer: TokenAnswer | undefined;
    try {
      ({ body: answer } = await client.post<TokenAnswer | undefined>('', form.toString(), {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        retry: false,
      }));
    } catch (e) {
      const status = e instanceof BaseError ? e.params['status'] : undefined;
      if (typeof status === 'number' && status >= 400 && status < 500) {
        // A wrong key, no delegation of the scope, a mailbox not in the domain.
        throw EmailAuthenticationError.from(e, { connection: this.name, op: 'token' });
      }
      throw e;
    }
    const value = answer?.access_token;
    if (typeof value !== 'string' || value === '') {
      throw new EmailProviderError({ connection: this.name, op: 'token' });
    }
    const lifeS = typeof answer?.expires_in === 'number' ? answer.expires_in : TOKEN_LIFE_S;
    return { value, renewAt: Date.now() + lifeS * 1000 - RENEW_BEFORE_MS };
  }

  /** A JSON part of a JWT: base64url of its UTF-8. */
  private _base64Json(value: object): string {
    return Buffer.from(JSON.stringify(value)).toString('base64url');
  }

  /** The `reason` of the first error and the `status` of Google's error answer. */
  private _errorOf(answer: unknown): { reason?: string; status?: string } {
    const error = this._fieldOf(answer, 'error');
    const errors = this._fieldOf(error, 'errors');
    const [first] = Array.isArray(errors) ? (errors as unknown[]) : [];
    const reason = this._fieldOf(first, 'reason');
    const status = this._fieldOf(error, 'status');
    return {
      ...(typeof reason === 'string' ? { reason } : {}),
      ...(typeof status === 'string' ? { status } : {}),
    };
  }

  /** A field of an object of an answer; `undefined` when it is no object or has no such field. */
  private _fieldOf(value: unknown, key: string): unknown {
    return typeof value === 'object' && value !== null && key in value
      ? (value as Readonly<Record<string, unknown>>)[key]
      : undefined;
  }

  /**
   * Runs the first token request within `limitMs` (`0` for no limit).
   * @throws {EmailTimeoutError} when it takes longer.
   */
  private async _limited(running: Promise<unknown>, limitMs: number): Promise<void> {
    if (limitMs === 0) {
      await running;
      return;
    }
    // A late failure, after the limit, is not left unhandled.
    running.catch(() => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new EmailTimeoutError({ connection: this.name, op: 'connect' }));
      }, limitMs);
    });
    try {
      await Promise.race([running, expired]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** The message as MIME, written by nodemailer's `MailComposer`, its `Bcc` header kept. */
  private _mimeOf(wire: WireContentEmail): Promise<Buffer> {
    const mailbox = (a: WireAddress): string | { name: string; address: string } =>
      a.name === undefined ? a.address : { name: a.name, address: a.address };
    const node = new MailComposer({
      from: mailbox(wire.from),
      ...(wire.to.length === 0 ? {} : { to: wire.to.map(mailbox) }),
      ...(wire.cc.length === 0 ? {} : { cc: wire.cc.map(mailbox) }),
      ...(wire.bcc.length === 0 ? {} : { bcc: wire.bcc.map(mailbox) }),
      ...(wire.replyTo === undefined ? {} : { replyTo: mailbox(wire.replyTo) }),
      subject: wire.subject,
      ...(wire.text === undefined ? {} : { text: wire.text }),
      ...(wire.html === undefined ? {} : { html: wire.html }),
      attachments: wire.attachments.map((a) => ({
        filename: a.filename,
        content: Buffer.from(a.content),
        ...(a.contentType === undefined ? {} : { contentType: a.contentType }),
        ...(a.contentId === undefined ? {} : { cid: a.contentId }),
      })),
      headers: { ...wire.headers },
    }).compile();
    // Gmail delivers to the Bcc header and removes it from the copies.
    node.keepBcc = true;
    return node.build();
  }
}
