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
  type WireAttachment,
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
  EMAIL_SPARKPOST_BASE_URL,
  EmailSparkpostConfig,
  type EmailSparkpostOptions,
} from './config/sparkpost.config.ts';

/** The setup of `EmailSparkpost`: `.configure(...)`, `.attach()`. */
export class EmailSparkpostSetup extends EmailSetup<EmailSparkpost, EmailSparkpostOptions> {}

/** The answer of `POST /api/v1/transmissions`. */
interface SparkpostAnswer {
  readonly results?: {
    readonly id?: string;
    readonly total_accepted_recipients?: number;
    readonly total_rejected_recipients?: number;
  };
}

/** The media type of an attachment without one; SparkPost needs one. */
const OCTET_STREAM = 'application/octet-stream';

/** The error codes of SparkPost (`errors[0].code` of its answer) that say more than the status. */
const CODES: Readonly<Record<string, EmailErrorClass>> = {
  '1100': EmailAuthenticationError, // a DKIM key of the sending domain that is not verified
  '2101': EmailQuotaError, // a sending limit of the account (420)
  '7001': EmailAuthenticationError, // a sending domain that is not configured or verified
};

/** The statuses of SparkPost that `classOfStatus` does not know. */
const STATUSES: Readonly<Record<number, EmailErrorClass>> = {
  420: EmailQuotaError, // a daily, monthly or sandbox sending limit
};

/**
 * SparkPost over its HTTP API (`POST /api/v1/transmissions`), through `HttpClient` of
 * `@leyyo/http`, without the SDK: `EmailSparkpost.configure(EMAIL_SPARKPOST_CONFIG)` reads
 * `EMAIL_SPARKPOST_*`, `.configure({ apiKey })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`). Opening makes no call: a sending-only key can read
 * nothing else, so a wrong key shows at the first send and `ping` only checks that the connection
 * is open.
 */
export class EmailSparkpost extends EmailBase<HttpClient, EmailSparkpostOptions> {
  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: EmailSparkpostOptions): readonly EmailTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /** The setup of a SparkPost connection; `main` without a name. */
  static create(name?: string): EmailSparkpostSetup {
    return new EmailSparkpostSetup(
      name,
      (settings, n, _library, hooks) => new EmailSparkpost(n, settings, hooks),
      EmailSparkpostConfig,
    );
  }

  protected constructor(
    name: string,
    settings: EmailSettings<EmailSparkpostOptions, EmailSparkpostOptions>,
    hooks: HookSet<EmailHook> | undefined,
  ) {
    super('sparkpost', name, settings, undefined, hooks);
  }

  protected open(): Promise<HttpClient> {
    const { apiKey, baseUrl, callTimeoutMs } = this.resolved();
    const timeoutMs = callTimeoutMs ?? EMAIL_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'sparkpost',
        baseUrl: baseUrl ?? EMAIL_SPARKPOST_BASE_URL,
        // A third party: no correlation id, no baggage; only its own key. SparkPost takes the key
        // as the whole `Authorization` or as the user of Basic; the client writes only the latter.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        shouldSendToken: true,
        basicAuth: { user: apiKey, password: '' },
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
      // The `To` header of a cc or bcc recipient is the first `to`; without one it has none.
      throw new EmailInvalidError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        field: 'to',
      });
    }
    const { body } = await native.post<SparkpostAnswer | undefined>(
      'api/v1/transmissions',
      this._bodyOf(wire),
      { signal, retry: false },
    );
    const results = body?.results;
    const id = results?.id;
    if (typeof id !== 'string' || id === '') {
      throw new EmailProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    if (results?.total_accepted_recipients === 0) {
      // Every recipient was refused (suppressed, invalid).
      throw new EmailRejectedError({ connection: this.name, driver: this.tech, op: 'send' });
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
    const code = this._codeOf(e.sensitive['body']);
    const byCode = code === undefined ? undefined : CODES[code];
    return byCode ?? this._classOfStatus(e.params['status']);
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    return e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
  }

  /** The class of a status, with SparkPost's own 420. */
  private _classOfStatus(status: unknown): EmailErrorClass | undefined {
    if (typeof status !== 'number') {
      return undefined;
    }
    return STATUSES[status] ?? this.classOfStatus(status);
  }

  /** The code of the first error of an error answer (`{ errors: [{ message, code }] }`). */
  private _codeOf(answer: unknown): string | undefined {
    if (typeof answer !== 'object' || answer === null || !('errors' in answer)) {
      return undefined;
    }
    const { errors } = answer;
    const first: unknown = Array.isArray(errors) ? errors[0] : undefined;
    const code =
      typeof first === 'object' && first !== null && 'code' in first ? first.code : undefined;
    return typeof code === 'string' || typeof code === 'number' ? String(code) : undefined;
  }

  /** The JSON body of `POST /api/v1/transmissions`. */
  private _bodyOf(wire: WireEmail): Record<string, unknown> {
    // A recipient of a copy gets the first `to` in its `To` header (`header_to`); the `CC` header
    // lists the copies, a hidden copy shows in no header.
    const [first] = wire.to;
    const headerTo = first?.address;
    const tags = wire.tags.length === 0 ? {} : { tags: wire.tags };
    const recipients = [
      ...wire.to.map((a) => ({ address: this._addressOf(a), ...tags })),
      ...[...wire.cc, ...wire.bcc].map((a) => ({
        address: { ...this._addressOf(a), header_to: headerTo },
        ...tags,
      })),
    ];
    const headers = {
      ...wire.headers,
      ...(wire.cc.length === 0 ? {} : { CC: wire.cc.map((a) => a.formatted).join(', ') }),
    };
    if (wire.template !== undefined) {
      return { recipients, ...this._templateOf(wire, wire.template) };
    }
    const files = wire.attachments.filter((a) => a.contentId === undefined);
    const inline = wire.attachments.filter((a) => a.contentId !== undefined);
    return {
      recipients,
      content: {
        from: this._addressOf(wire.from),
        subject: wire.subject,
        ...(wire.text === undefined ? {} : { text: wire.text }),
        ...(wire.html === undefined ? {} : { html: wire.html }),
        ...(wire.replyTo === undefined ? {} : { reply_to: wire.replyTo.formatted }),
        ...(Object.keys(headers).length === 0 ? {} : { headers }),
        ...(files.length === 0
          ? {}
          : { attachments: files.map((a) => this._fileOf(a, a.filename)) }),
        ...(inline.length === 0
          ? {}
          : { inline_images: inline.map((a) => this._fileOf(a, a.contentId ?? a.filename)) }),
      },
    };
  }

  /**
   * A stored template: `content.template_id`, its data as `substitution_data`, and in `override`
   * (a stored template applies no `content` but its id) the sender, the reply-to address and the
   * headers, the subject among them. SparkPost takes no `CC` header there (each recipient sets
   * its own), so the copies are sent but listed in no header.
   * @throws {EmailInvalidError} for files: a stored template sends its own.
   */
  private _templateOf(wire: WireEmail, template: WireTemplate): Record<string, unknown> {
    if (wire.attachments.length > 0) {
      throw new EmailInvalidError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        field: 'attachments',
      });
    }
    const headers = {
      ...wire.headers,
      ...(wire.subject === undefined ? {} : { Subject: wire.subject }),
    };
    return {
      content: { template_id: template.id },
      ...(Object.keys(template.data).length === 0 ? {} : { substitution_data: template.data }),
      override: {
        from: this._addressOf(wire.from),
        ...(wire.replyTo === undefined ? {} : { reply_to: wire.replyTo.formatted }),
        ...(Object.keys(headers).length === 0 ? {} : { headers }),
      },
    };
  }

  /** A file as SparkPost takes it; an inline image is named by its content id (`cid:<name>`). */
  private _fileOf(a: WireAttachment, name: string): Record<string, string> {
    return {
      name,
      type: a.contentType ?? OCTET_STREAM,
      data: Buffer.from(a.content).toString('base64'),
    };
  }

  /** A mailbox as SparkPost takes it: `{ email, name }`. */
  private _addressOf(a: WireAddress): Record<string, string> {
    return a.name === undefined ? { email: a.address } : { email: a.address, name: a.name };
  }
}
