import { BaseError, DeveloperError, networkErrors, type HookSet } from '@leyyo/core';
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
  type EmailTransport,
} from '@leyyo/email';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import type MailComposer from 'nodemailer/lib/mail-composer';
import { AsyncLocalStorage } from 'node:async_hooks';
import { gcpCredentials, type GcpBearerProvider } from '@leyyo/cloud-gcp';
import {
  EMAIL_GMAIL_API_URL,
  EMAIL_GMAIL_SCOPE,
  EmailGmailConfig,
  type EmailGmailOptions,
} from './config/gmail.config.ts';

/** The setup of `EmailGmail`: `.configure(...)`, `.attach()`. */
export class EmailGmailSetup extends EmailSetup<EmailGmail, EmailGmailOptions> {}

/** The part of Gmail's `Message` the driver reads. */
interface GmailMessage {
  readonly id?: unknown;
}

/** How long the first token may take at connect when the options give none. */
const CONNECT_TIMEOUT_MS = 10_000;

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

/** What the client says of the call a token is for: its time limit. */
type TokenCall = Parameters<GcpBearerProvider>[0];

/**
 * Google Workspace over the Gmail API (`POST users/{mailbox}/messages/send` with the message as
 * base64url MIME in `raw`), through `HttpClient` of `@leyyo/http`, without Google's SDK. A
 * service account with domain-wide delegation acts as the sending mailbox: `@leyyo/cloud-gcp`
 * gives one auth per mailbox (`subject` the mailbox, scope `gmail.send`), and
 * `google-auth-library` signs its JWT and keeps its token.
 * `EmailGmail.configure(EMAIL_GMAIL_CONFIG)` reads `EMAIL_GMAIL_*`,
 * `.configure({ credentialsJson, from })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * The sender of a message is the mailbox the token is taken for: a message with its own `from` is
 * sent from that mailbox of the domain. The MIME is written by nodemailer's `MailComposer`, the
 * `Bcc` header kept (Gmail sends to it and removes it). Gmail has no tags; they are dropped.
 */
export class EmailGmail extends EmailBase<HttpClient, EmailGmailOptions> {
  /** The mailbox of the send on its way, for the token provider of the client. */
  private readonly _mailbox = new AsyncLocalStorage<string>();
  /** The token of each mailbox: one auth per mailbox, made once, shared by concurrent sends. */
  private readonly _bearers = new Map<string, Promise<GcpBearerProvider>>();
  /** The address of the options' `from`: the mailbox of a call outside a send. */
  private _defaultMailbox: string | undefined;
  /** nodemailer's `MailComposer`, loading or loaded by the first open. */
  private _composerModule: Promise<typeof MailComposer> | undefined;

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
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: EmailGmailOptions): readonly EmailTransport[] {
    return options.apiUrl === undefined ? [] : [{ address: options.apiUrl }];
  }

  /**
   * Creates the client of Gmail and takes the token of the options' `from` within the connect
   * limit (a wrong key, a missing delegation or an unknown mailbox stops the start). Without a
   * `from` no mailbox is known before the first send: an eager connection then takes a token of
   * the service account itself, so a wrong key still stops the start; a lazy one leaves the token
   * to its first send, which takes the one of its sender.
   * @throws {DeveloperError} `leyyo.cloud.gcp.invalid-credentials`,
   * `leyyo.cloud.gcp.subject-with-impersonation`.
   */
  protected async open(): Promise<HttpClient> {
    const options = this.resolved();
    await this._composer();
    const timeoutMs = options.callTimeoutMs ?? EMAIL_CALL_TIMEOUT_MS;
    const limit = timeoutMs === 0 ? {} : { timeoutMs };
    // A third party: no correlation id, no baggage.
    const client = new HttpClient({
      ...this.insecureOption(),
      name: 'gmail',
      baseUrl: options.apiUrl ?? EMAIL_GMAIL_API_URL,
      shouldSendCorrelationId: false,
      shouldPropagate: false,
      shouldSendToken: true,
      tokenProvider: this.preparedToken(this._currentToken()),
      ...limit,
    });
    this._defaultMailbox = this._addressOf(options.from);
    const limitMs = options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
    if (this._defaultMailbox !== undefined) {
      await this._limited(this._tokenOf(this._defaultMailbox), limitMs);
    } else if (this.$leyyo.isEager()) {
      await this._limited(this._accountToken(), limitMs);
    }
    return client;
  }

  protected disconnect(): Promise<void> {
    // The clients hold no connection of their own; the next open takes new tokens.
    this._bearers.clear();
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
      throw new EmailProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    return { messageId: id, accepted: wire.recipients };
  }

  /** It writes the message itself, so it sends the message's own `Message-ID`. */
  protected override readonly canSetMessageId: boolean = true;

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

  protected override errorReasonOf(e: unknown): string | undefined {
    if (!(e instanceof BaseError)) {
      return undefined;
    }
    const { reason, status } = this._errorOf(e.sensitive['body']);
    return reason ?? status;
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

  /** `_tokenOfCurrent` as a token provider that hears of a refused token, for every mailbox. */
  private _currentToken(): () => Promise<string> {
    return Object.assign((call?: TokenCall) => this._tokenOfCurrent(call), {
      refuse: (token: string): void => {
        for (const bearer of this._bearers.values()) {
          // Each provider knows its own token; one of an older `@leyyo/cloud-gcp` has no `refuse`.
          void bearer.then(
            (provider) => {
              (provider as { refuse?: (token: string) => void }).refuse?.(token);
            },
            () => undefined,
          );
        }
      },
    });
  }

  /**
   * The token of the mailbox of the send on its way, else of the options' `from`.
   * @throws {DeveloperError} `leyyo.email.gmail.no-mailbox` for a call of the client outside a send
   * without a `from`.
   */
  private _tokenOfCurrent(call?: TokenCall): Promise<string> {
    const mailbox = this._mailbox.getStore() ?? this._defaultMailbox;
    if (mailbox === undefined) {
      throw new DeveloperError(
        'leyyo.email.gmail.no-mailbox',
        'A call of the Gmail client outside a send needs the from of the connection',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The token of the service account is taken for one mailbox (the sub of its JWT): the sender of the message, else the from of the options.',
          fix: 'Give the connection a from (EMAIL_GMAIL_FROM), or send through connection.send(...).',
        },
      );
    }
    return this._tokenOf(mailbox, call);
  }

  /**
   * The token of a mailbox: `google-auth-library` keeps and renews it; the auth of the mailbox is
   * made once.
   * @throws {EmailAuthenticationError} when Google refuses the JWT (`invalid_grant`,
   * `unauthorized_client`, `access_denied`: a wrong key, no delegation of the scope, a mailbox not
   * in the domain); {EmailUnavailableError} when the token endpoint cannot be reached.
   * @see RFC 7523
   */
  private async _tokenOf(mailbox: string, call?: TokenCall): Promise<string> {
    let bearer = this._bearers.get(mailbox);
    if (bearer === undefined) {
      bearer = this._bearerOf(mailbox);
      this._bearers.set(mailbox, bearer);
      // A failed auth is made again by the next call.
      bearer.catch(() => this._bearers.delete(mailbox));
    }
    const provider = await bearer;
    try {
      return await provider(call);
    } catch (e) {
      throw this._tokenErrorOf(e);
    }
  }

  /**
   * Takes a token of the service account itself, for no mailbox: it checks the key at an eager open
   * without a `from`. A mailbox's delegation is checked by the token of its first send.
   * @throws {EmailAuthenticationError} when Google refuses the JWT; {EmailUnavailableError} when
   * the token endpoint cannot be reached.
   */
  private async _accountToken(): Promise<void> {
    const auth = await gcpCredentials.authOf({ ...this.resolved(), scopes: [EMAIL_GMAIL_SCOPE] });
    try {
      await gcpCredentials.bearerOf(auth)();
    } catch (e) {
      throw this._tokenErrorOf(e);
    }
  }

  /** The bearer of one mailbox: the credentials of the options acting for it. */
  private async _bearerOf(mailbox: string): Promise<GcpBearerProvider> {
    const auth = await gcpCredentials.authOf({
      ...this.resolved(),
      subject: mailbox,
      scopes: [EMAIL_GMAIL_SCOPE],
    });
    return gcpCredentials.bearerOf(auth);
  }

  /** The error of a token that failed: the class of the email area for an answer or the network. */
  private _tokenErrorOf(e: unknown): unknown {
    if (e instanceof BaseError) {
      return e;
    }
    const status = this._fieldOf(this._fieldOf(e, 'response'), 'status');
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return EmailAuthenticationError.from(e, {
        connection: this.name,
        driver: this.tech,
        op: 'token',
      });
    }
    if (networkErrors.codeOf(e) !== undefined) {
      return EmailUnavailableError.from(e, {
        connection: this.name,
        driver: this.tech,
        op: 'token',
      });
    }
    return e;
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
        reject(new EmailTimeoutError({ connection: this.name, driver: this.tech, op: 'connect' }));
      }, limitMs);
    });
    try {
      await Promise.race([running, expired]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * nodemailer's `MailComposer`, loaded once by the first open: an application whose connection
   * never opens never loads nodemailer.
   */
  private _composer(): Promise<typeof MailComposer> {
    this._composerModule ??= import('nodemailer/lib/mail-composer').then((m) => m.default);
    return this._composerModule;
  }

  /** The message as MIME, written by nodemailer's `MailComposer`, its `Bcc` header kept. */
  private async _mimeOf(wire: WireContentEmail): Promise<Buffer> {
    const Composer = await this._composer();
    const mailbox = (a: WireAddress): string | { name: string; address: string } =>
      a.name === undefined ? a.address : { name: a.name, address: a.address };
    const node = new Composer({
      from: mailbox(wire.from),
      ...(wire.to.length === 0 ? {} : { to: wire.to.map(mailbox) }),
      ...(wire.cc.length === 0 ? {} : { cc: wire.cc.map(mailbox) }),
      ...(wire.bcc.length === 0 ? {} : { bcc: wire.bcc.map(mailbox) }),
      ...(wire.replyTo === undefined ? {} : { replyTo: mailbox(wire.replyTo) }),
      subject: wire.subject,
      ...(wire.messageId === undefined ? {} : { messageId: wire.messageId }),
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
