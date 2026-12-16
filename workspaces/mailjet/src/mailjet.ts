import { BaseError, type HookSet } from '@leyyo/core';
import {
  EMAIL_CALL_TIMEOUT_MS,
  EmailBase,
  EmailInvalidError,
  EmailProviderError,
  EmailSetup,
  EmailTimeoutError,
  EmailUnavailableError,
  type EmailErrorClass,
  type EmailHook,
  type EmailSent,
  type EmailSettings,
  type WireAddress,
  type WireAttachment,
  type WireEmail,
  type EmailTransport,
} from '@leyyo/email';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import {
  EMAIL_MAILJET_BASE_URL,
  EmailMailjetConfig,
  type EmailMailjetOptions,
} from './config/mailjet.config.ts';

/** The setup of `EmailMailjet`: `.configure(...)`, `.attach()`. */
export class EmailMailjetSetup extends EmailSetup<EmailMailjet, EmailMailjetOptions> {}

/** A mailbox as Mailjet takes it. */
interface MailjetMailbox {
  readonly Email: string;
  readonly Name?: string;
}

/** An error of one message in Mailjet's answer. */
interface MailjetError {
  readonly ErrorCode?: string;
  readonly StatusCode?: number;
  readonly ErrorMessage?: string;
}

/** The result of one message in the answer of `POST /v3.1/send`. */
interface MailjetResult {
  readonly Status?: string;
  readonly To?: readonly { readonly Email?: string; readonly MessageUUID?: string }[];
  readonly Errors?: readonly MailjetError[];
}

/** The answer of `POST /v3.1/send`; also the body of its errors. */
interface MailjetAnswer {
  readonly Messages?: readonly MailjetResult[];
  readonly StatusCode?: number;
}

/** The media type of an attachment without one; Mailjet needs one. */
const OCTET_STREAM = 'application/octet-stream';

/**
 * Mailjet over its Send API v3.1 (`POST /v3.1/send`), through `HttpClient` of `@leyyo/http`,
 * without the SDK: `EmailMailjet.configure(EMAIL_MAILJET_CONFIG)` reads `EMAIL_MAILJET_*`,
 * `.configure({ apiKey, secretKey })` takes the options. The application attaches an http-client
 * provider (`@leyyo/http-fetch`). Opening makes no call, so a wrong key shows at the first send
 * and `ping` only checks that the connection is open. One message per call; Mailjet keeps one
 * campaign per message: the first tag is sent as `CustomCampaign`, the others are dropped.
 */
export class EmailMailjet extends EmailBase<HttpClient, EmailMailjetOptions> {
  private _isSandbox = false;

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: EmailMailjetOptions): readonly EmailTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /** The setup of a Mailjet connection; `main` without a name. */
  static create(name?: string): EmailMailjetSetup {
    return new EmailMailjetSetup(
      name,
      (settings, n, _library, hooks) => new EmailMailjet(n, settings, hooks),
      EmailMailjetConfig,
    );
  }

  protected constructor(
    name: string,
    settings: EmailSettings<EmailMailjetOptions, EmailMailjetOptions>,
    hooks: HookSet<EmailHook> | undefined,
  ) {
    super('mailjet', name, settings, undefined, hooks);
  }

  protected open(): Promise<HttpClient> {
    const { apiKey, secretKey, baseUrl, sandboxMode, callTimeoutMs } = this.resolved();
    const timeoutMs = callTimeoutMs ?? EMAIL_CALL_TIMEOUT_MS;
    this._isSandbox = sandboxMode === true;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'mailjet',
        baseUrl: baseUrl ?? EMAIL_MAILJET_BASE_URL,
        // A third party: no correlation id, no baggage; only its own keys.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        shouldSendToken: true,
        basicAuth: { user: apiKey, password: secretKey },
        // 0 leaves the time to the client's provider.
        ...(timeoutMs === 0 ? {} : { timeoutMs }),
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  protected async deliver(
    native: HttpClient,
    wire: WireEmail,
    signal: AbortSignal,
  ): Promise<EmailSent> {
    if (wire.to.length === 0) {
      // Mailjet needs a `To`; a message to cc or bcc only never reaches it.
      throw new EmailInvalidError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        field: 'to',
      });
    }
    const { body } = await native.post<MailjetAnswer | undefined>('v3.1/send', this._bodyOf(wire), {
      signal,
      retry: false,
    });
    const [result] = body?.Messages ?? [];
    // `MessageID` is a number above 2^53 that JSON.parse rounds; `MessageUUID` is exact.
    const id = result?.To?.[0]?.MessageUUID;
    if (result?.Status !== 'success' || typeof id !== 'string' || id === '') {
      // A 200 that is no success: the class of its own status.
      const status = result?.Errors?.[0]?.StatusCode;
      const cls = typeof status === 'number' ? this.classOfStatus(status) : EmailProviderError;
      throw new cls({ connection: this.name, driver: this.tech, op: 'send' });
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
    // Mailjet's error codes (`send-0003`, `mj-0013`) are about the fields of the request; the
    // status of the message's first error says what kind it is, then the status of the answer.
    const own = this._statusOf(e.sensitive['body']);
    if (own !== undefined) {
      return this.classOfStatus(own);
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** The `StatusCode` of the first message's first error in an error answer, when there is one. */
  private _statusOf(answer: unknown): number | undefined {
    if (typeof answer !== 'object' || answer === null || !('Messages' in answer)) {
      return undefined;
    }
    const { Messages } = answer as MailjetAnswer;
    const status = Messages?.[0]?.Errors?.[0]?.StatusCode;
    return typeof status === 'number' ? status : undefined;
  }

  /** The JSON body of `POST /v3.1/send`: one message. */
  private _bodyOf(wire: WireEmail): Record<string, unknown> {
    const [tag] = wire.tags;
    const files = wire.attachments.filter((a) => a.contentId === undefined);
    const inline = wire.attachments.filter((a) => a.contentId !== undefined);
    const message = {
      From: this._mailboxOf(wire.from),
      To: wire.to.map((a) => this._mailboxOf(a)),
      ...(wire.cc.length === 0 ? {} : { Cc: wire.cc.map((a) => this._mailboxOf(a)) }),
      ...(wire.bcc.length === 0 ? {} : { Bcc: wire.bcc.map((a) => this._mailboxOf(a)) }),
      ...(wire.replyTo === undefined ? {} : { ReplyTo: this._mailboxOf(wire.replyTo) }),
      ...(wire.subject === undefined ? {} : { Subject: wire.subject }),
      ...(wire.text === undefined ? {} : { TextPart: wire.text }),
      // A template of Mailjet by its numeric id, its variables read by the template language.
      ...(wire.template === undefined
        ? {}
        : {
            TemplateID: this.numericTemplateId(wire.template),
            TemplateLanguage: true,
            ...(Object.keys(wire.template.data).length === 0
              ? {}
              : { Variables: wire.template.data }),
          }),
      ...(wire.html === undefined ? {} : { HTMLPart: wire.html }),
      ...(files.length === 0 ? {} : { Attachments: files.map((a) => this._fileOf(a)) }),
      ...(inline.length === 0 ? {} : { InlinedAttachments: inline.map((a) => this._fileOf(a)) }),
      ...(Object.keys(wire.headers).length === 0 ? {} : { Headers: wire.headers }),
      ...(tag === undefined ? {} : { CustomCampaign: tag }),
    };
    return { ...(this._isSandbox ? { SandboxMode: true } : {}), Messages: [message] };
  }

  /** A file as Mailjet takes it; `ContentID` for an inline image. */
  private _fileOf(a: WireAttachment): Record<string, string> {
    return {
      ContentType: a.contentType ?? OCTET_STREAM,
      Filename: a.filename,
      Base64Content: Buffer.from(a.content).toString('base64'),
      ...(a.contentId === undefined ? {} : { ContentID: a.contentId }),
    };
  }

  /** A mailbox as Mailjet takes it: `{ Email, Name }`. */
  private _mailboxOf(a: WireAddress): MailjetMailbox {
    return a.name === undefined ? { Email: a.address } : { Email: a.address, Name: a.name };
  }
}
