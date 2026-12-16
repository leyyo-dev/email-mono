import { BaseError, type HookSet } from '@leyyo/core';
import {
  EMAIL_CALL_TIMEOUT_MS,
  EmailAuthenticationError,
  EmailBase,
  EmailInvalidError,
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
  type WireEmail,
  type WireTemplate,
  type EmailTransport,
} from '@leyyo/email';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import {
  EMAIL_POSTMARK_BASE_URL,
  EmailPostmarkConfig,
  type EmailPostmarkOptions,
} from './config/postmark.config.ts';

/** The setup of `EmailPostmark`: `.configure(...)`, `.attach()`. */
export class EmailPostmarkSetup extends EmailSetup<EmailPostmark, EmailPostmarkOptions> {}

/** The answer of `POST /email`, and the body of Postmark's errors. */
interface PostmarkAnswer {
  readonly MessageID?: string;
  readonly ErrorCode?: number;
  readonly Message?: string;
}

/** How long the check of the token at connect may take when the options give none. */
const CONNECT_TIMEOUT_MS = 10_000;

/** The media type of an attachment without one; Postmark needs one. */
const OCTET_STREAM = 'application/octet-stream';

/** The error codes of Postmark (`ErrorCode` of its answer) that say more than the status. */
const CODES: Readonly<Partial<Record<number, EmailErrorClass>>> = {
  10: EmailAuthenticationError, // no valid server token
  100: EmailUnavailableError, // maintenance
  101: EmailProviderError, // an internal error of Postmark
  300: EmailRejectedError, // invalid email request
  400: EmailAuthenticationError, // the sender signature was not found
  401: EmailAuthenticationError, // the sender signature is not confirmed
  405: EmailQuotaError, // not allowed to send: out of credits
  406: EmailRejectedError, // an inactive recipient (bounced, unsubscribed, spam complaint)
  412: EmailAuthenticationError, // the account is pending approval
  1480: EmailAuthenticationError, // sending is not allowed from this IP address
};

/**
 * Postmark over its HTTP API (`POST /email`), through `HttpClient` of `@leyyo/http`, without the
 * SDK: `EmailPostmark.configure(EMAIL_POSTMARK_CONFIG)` reads `EMAIL_POSTMARK_*`,
 * `.configure({ serverToken })` takes the options. The application attaches an http-client
 * provider (`@leyyo/http-fetch`). Opening reads the server of the token (`GET /server`, free);
 * `ping` reads it again. Postmark keeps one tag per message: the first tag is sent, the others are
 * dropped.
 */
export class EmailPostmark extends EmailBase<HttpClient, EmailPostmarkOptions> {
  private _stream: string | undefined;

  /** The setup of a Postmark connection; `main` without a name. */
  static create(name?: string): EmailPostmarkSetup {
    return new EmailPostmarkSetup(
      name,
      (settings, n, _library, hooks) => new EmailPostmark(n, settings, hooks),
      EmailPostmarkConfig,
    );
  }

  protected constructor(
    name: string,
    settings: EmailSettings<EmailPostmarkOptions, EmailPostmarkOptions>,
    hooks: HookSet<EmailHook> | undefined,
  ) {
    super('postmark', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: EmailPostmarkOptions): readonly EmailTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /** Creates the client and checks the token within the connect limit. */
  protected async open(): Promise<HttpClient> {
    const { serverToken, baseUrl, messageStream, connectTimeoutMs, callTimeoutMs } =
      this.resolved();
    const timeoutMs = callTimeoutMs ?? EMAIL_CALL_TIMEOUT_MS;
    const client = new HttpClient({
      ...this.insecureOption(),
      name: 'postmark',
      baseUrl: baseUrl ?? EMAIL_POSTMARK_BASE_URL,
      // A third party: no correlation id, no baggage, no bearer token; its own header only.
      shouldSendCorrelationId: false,
      shouldPropagate: false,
      shouldSendToken: false,
      headers: { 'X-Postmark-Server-Token': serverToken, Accept: 'application/json' },
      // 0 leaves the time to the client's provider.
      ...(timeoutMs === 0 ? {} : { timeoutMs }),
    });
    const connectMs = connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
    await client.get('server', {
      ...(connectMs === 0 ? {} : { timeoutMs: connectMs }),
      retry: false,
    });
    this._stream = messageStream;
    return client;
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    await native.get('server', { signal, retry: false });
  }

  protected async deliver(
    native: HttpClient,
    wire: WireEmail,
    signal: AbortSignal,
  ): Promise<EmailSent> {
    if (wire.to.length === 0) {
      // Postmark needs a `To`; a message to cc or bcc only never reaches it.
      throw new EmailInvalidError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        field: 'to',
      });
    }
    if (wire.template !== undefined && wire.subject !== undefined) {
      // The template renders the subject; withTemplate takes none.
      throw new EmailInvalidError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        field: 'subject',
      });
    }
    const path = wire.template === undefined ? 'email' : 'email/withTemplate';
    const { body } = await native.post<PostmarkAnswer | undefined>(path, this._bodyOf(wire), {
      signal,
      retry: false,
    });
    const code = body?.ErrorCode ?? 0;
    const id = body?.MessageID;
    if (code !== 0 || typeof id !== 'string' || id === '') {
      // A 200 that is no success: the class of its code.
      const cls = CODES[code] ?? EmailProviderError;
      throw new cls({ connection: this.name, driver: this.tech, op: 'send', errorCode: code });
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
    const answer = e.sensitive['body'];
    const code =
      typeof answer === 'object' && answer !== null && 'ErrorCode' in answer
        ? answer.ErrorCode
        : undefined;
    const byCode = typeof code === 'number' ? CODES[code] : undefined;
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    const answer = e instanceof BaseError ? e.sensitive['body'] : undefined;
    const code =
      typeof answer === 'object' && answer !== null && 'ErrorCode' in answer
        ? answer.ErrorCode
        : undefined;
    return typeof code === 'number' ? String(code) : undefined;
  }

  /** The JSON body of `POST /email`. */
  private _bodyOf(wire: WireEmail): Record<string, unknown> {
    const [tag] = wire.tags;
    const headers = Object.entries(wire.headers).map(([Name, Value]) => ({ Name, Value }));
    return {
      From: wire.from.formatted,
      To: this._listOf(wire.to),
      ...(wire.cc.length === 0 ? {} : { Cc: this._listOf(wire.cc) }),
      ...(wire.bcc.length === 0 ? {} : { Bcc: this._listOf(wire.bcc) }),
      ...(wire.replyTo === undefined ? {} : { ReplyTo: wire.replyTo.formatted }),
      ...(wire.subject === undefined ? {} : { Subject: wire.subject }),
      ...(wire.html === undefined ? {} : { HtmlBody: wire.html }),
      ...(wire.text === undefined ? {} : { TextBody: wire.text }),
      ...(wire.template === undefined ? {} : this._templateOf(wire.template)),
      ...(headers.length === 0 ? {} : { Headers: headers }),
      ...(wire.attachments.length === 0
        ? {}
        : {
            Attachments: wire.attachments.map((a) => ({
              Name: a.filename,
              Content: Buffer.from(a.content).toString('base64'),
              ContentType: a.contentType ?? OCTET_STREAM,
              ...(a.contentId === undefined ? {} : { ContentID: `cid:${a.contentId}` }),
            })),
          }),
      ...(tag === undefined ? {} : { Tag: tag }),
      ...(this._stream === undefined ? {} : { MessageStream: this._stream }),
    };
  }

  /**
   * A template of `withTemplate`: an id of digits is its `TemplateId`, any other its
   * `TemplateAlias`; the data is the `TemplateModel`.
   */
  private _templateOf(template: WireTemplate): Record<string, unknown> {
    return {
      ...(/^\d+$/.test(template.id)
        ? { TemplateId: Number(template.id) }
        : { TemplateAlias: template.id }),
      TemplateModel: template.data,
    };
  }

  /** Mailboxes as Postmark takes them: one string, comma-separated. */
  private _listOf(addresses: readonly WireAddress[]): string {
    return addresses.map((a) => a.formatted).join(', ');
  }
}
