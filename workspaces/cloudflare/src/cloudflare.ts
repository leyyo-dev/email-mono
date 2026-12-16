import { BaseError, DeveloperError, type HookSet } from '@leyyo/core';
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
import {
  EMAIL_CLOUDFLARE_BASE_URL,
  EMAIL_CLOUDFLARE_MAX_ATTACHMENT_BYTES,
  EMAIL_CLOUDFLARE_MAX_RECIPIENTS,
  EmailCloudflareConfig,
  type EmailCloudflareOptions,
} from './config/cloudflare.config.ts';

/** The setup of `EmailCloudflare`: `.configure(...)`, `.attach()`. */
export class EmailCloudflareSetup extends EmailSetup<EmailCloudflare, EmailCloudflareOptions> {}

/** The envelope of Cloudflare's API v4 around the answer of `email/sending/send`. */
interface SendAnswer {
  readonly success?: unknown;
  readonly errors?: readonly { readonly code?: unknown }[];
  readonly result?: {
    readonly message_id?: unknown;
    readonly permanent_bounces?: unknown;
    readonly suppressed_recipients?: unknown;
  } | null;
}

/** An account id: nothing that could leave the path. */
const ACCOUNT = /^[A-Za-z0-9]+$/;

/** The media type of an attachment without one; Cloudflare needs one. */
const OCTET_STREAM = 'application/octet-stream';

/**
 * The headers Cloudflare takes besides `X-...` ones; another is refused with
 * `E_HEADER_NOT_ALLOWED` and the whole message with it.
 */
const ALLOWED_HEADERS: ReadonlySet<string> = new Set(
  [
    'In-Reply-To',
    'References',
    'Thread-Index',
    'Thread-Topic',
    'List-Unsubscribe',
    'List-Unsubscribe-Post',
    'List-Id',
    'List-Archive',
    'List-Help',
    'List-Owner',
    'List-Post',
    'List-Subscribe',
    'Precedence',
    'Auto-Submitted',
    'Content-Language',
    'Keywords',
    'Comments',
    'Importance',
    'Priority',
    'Sensitivity',
    'Organization',
    'Require-Recipient-Valid-Since',
    'Expires',
    'Reply-By',
    'Archived-At',
  ].map((h) => h.toLowerCase()),
);

/** The error codes of Email Sending (`errors[].code`) and their classes. */
const CODES: Readonly<Partial<Record<number, EmailErrorClass>>> = {
  10001: EmailRejectedError, // invalid_request_schema
  10200: EmailRejectedError, // email.too_big
  10201: EmailRejectedError, // email.no_content_length
  10202: EmailRejectedError, // email.invalid
  10101: EmailAuthenticationError, // authentication.unauthorized
  10102: EmailAuthenticationError, // authentication.forbidden: the token may not send
  10103: EmailAuthenticationError, // authentication.bad_token_type
  10105: EmailAuthenticationError, // authentication.not_entitled
  10203: EmailAuthenticationError, // email.sending_disabled
  10207: EmailAuthenticationError, // email.account_suspended
  10000: EmailAuthenticationError, // not_found: the account or its sending
  10004: EmailQuotaError, // throttled
  10100: EmailUnavailableError, // authentication.upstream
  10002: EmailProviderError, // internal_server
  10003: EmailProviderError, // not_implemented
};

/**
 * Cloudflare Email Service over its REST API
 * (`POST accounts/{accountId}/email/sending/send` of the API v4), through `HttpClient` of
 * `@leyyo/http`, without the SDK: the API token as a bearer token.
 * `EmailCloudflare.configure(EMAIL_CLOUDFLARE_CONFIG)` reads `EMAIL_CLOUDFLARE_*`,
 * `.configure({ apiToken, accountId, from })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * Every field of a message is mapped (inline images with `content_id`); headers are limited to
 * Cloudflare's list and `X-...`, recipients to 50, files to 18 MiB, refused before the call. The
 * recipients that bounced at once or are suppressed are not `accepted`. Tags are dropped (none).
 * Opening makes no call. Cloudflare's Email Sending is in public beta (2026).
 */
export class EmailCloudflare extends EmailBase<HttpClient, EmailCloudflareOptions> {
  private _path = '';

  /** The setup of a Cloudflare connection; `main` without a name. */
  static create(name?: string): EmailCloudflareSetup {
    return new EmailCloudflareSetup(
      name,
      (settings, n, _library, hooks) => new EmailCloudflare(n, settings, hooks),
      EmailCloudflareConfig,
    );
  }

  protected constructor(
    name: string,
    settings: EmailSettings<EmailCloudflareOptions, EmailCloudflareOptions>,
    hooks: HookSet<EmailHook> | undefined,
  ) {
    super('cloudflare', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: EmailCloudflareOptions): readonly EmailTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call (a token allowed only to send may read nothing else).
   * @throws {DeveloperError} `leyyo.email.cloudflare.invalid-account`.
   */
  protected open(): Promise<HttpClient> {
    const { apiToken, accountId, baseUrl, callTimeoutMs } = this.resolved();
    if (!ACCOUNT.test(accountId)) {
      throw new DeveloperError(
        'leyyo.email.cloudflare.invalid-account',
        'The account of a Cloudflare e-mail connection is the id of a Cloudflare account',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The account id is a part of the path of the API (accounts/{accountId}/email/sending/send).',
          fix: 'Give the account id from the overview of the dashboard: EMAIL_CLOUDFLARE_ACCOUNT_ID=0123456789abcdef0123456789abcdef.',
        },
      );
    }
    this._path = `accounts/${accountId}/email/sending/send`;
    const timeoutMs = callTimeoutMs ?? EMAIL_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'cloudflare',
        baseUrl: baseUrl ?? EMAIL_CLOUDFLARE_BASE_URL,
        // A third party: no correlation id, no baggage; only its own token.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        shouldSendToken: true,
        tokenProvider: () => apiToken,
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
    this.refuseTemplate(wire);
    this._check(wire);
    const { body } = await native.post<SendAnswer | undefined>(this._path, this._bodyOf(wire), {
      signal,
      retry: false,
    });
    if (body?.success === false) {
      // A 200 that is no success: the class of its code.
      const code = body.errors?.[0]?.code;
      const cls = (typeof code === 'number' ? CODES[code] : undefined) ?? EmailProviderError;
      throw new cls({ connection: this.name, driver: this.tech, op: 'send', errorCode: code });
    }
    const id = body?.result?.message_id;
    if (typeof id !== 'string' || id === '') {
      throw new EmailProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    const dropped = new Set(
      [body?.result?.permanent_bounces, body?.result?.suppressed_recipients]
        .flatMap((list) => (Array.isArray(list) ? (list as unknown[]) : []))
        .filter((a): a is string => typeof a === 'string')
        .map((a) => a.toLowerCase()),
    );
    return {
      messageId: id,
      accepted: wire.recipients.filter((a) => !dropped.has(a.toLowerCase())),
    };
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
    const answer: unknown = e.sensitive['body'];
    const code =
      typeof answer === 'object' && answer !== null
        ? (answer as SendAnswer).errors?.[0]?.code
        : undefined;
    const byCode = typeof code === 'number' ? CODES[code] : undefined;
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    const answer: unknown = e instanceof BaseError ? e.sensitive['body'] : undefined;
    const code =
      typeof answer === 'object' && answer !== null
        ? (answer as SendAnswer).errors?.[0]?.code
        : undefined;
    return typeof code === 'number' ? String(code) : undefined;
  }

  /**
   * What Cloudflare refuses, refused before the call.
   * @throws {EmailInvalidError} `field: 'to'`, `'headers'` or `'attachments'`.
   */
  private _check(wire: WireEmail): void {
    const refuse = (field: string): never => {
      throw new EmailInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.recipients.length > EMAIL_CLOUDFLARE_MAX_RECIPIENTS) {
      refuse('to');
    }
    const isAllowed = (h: string): boolean =>
      /^x-/i.test(h) || ALLOWED_HEADERS.has(h.toLowerCase());
    if (!Object.keys(wire.headers).every(isAllowed)) {
      refuse('headers');
    }
    const bytes = wire.attachments.reduce((sum, a) => sum + a.content.byteLength, 0);
    if (bytes > EMAIL_CLOUDFLARE_MAX_ATTACHMENT_BYTES) {
      refuse('attachments');
    }
  }

  /** The body of `email/sending/send`. */
  private _bodyOf(wire: WireContentEmail): Record<string, unknown> {
    const list = (addresses: readonly WireAddress[]): { address: string; name?: string }[] =>
      addresses.map((a) => this._addressOf(a));
    return {
      from: this._addressOf(wire.from),
      ...(wire.to.length === 0 ? {} : { to: list(wire.to) }),
      ...(wire.cc.length === 0 ? {} : { cc: list(wire.cc) }),
      ...(wire.bcc.length === 0 ? {} : { bcc: list(wire.bcc) }),
      ...(wire.replyTo === undefined ? {} : { reply_to: this._addressOf(wire.replyTo) }),
      subject: wire.subject,
      ...(wire.text === undefined ? {} : { text: wire.text }),
      ...(wire.html === undefined ? {} : { html: wire.html }),
      ...(wire.attachments.length === 0
        ? {}
        : {
            attachments: wire.attachments.map((a) => ({
              filename: a.filename,
              type: a.contentType ?? OCTET_STREAM,
              content: Buffer.from(a.content).toString('base64'),
              ...(a.contentId === undefined
                ? { disposition: 'attachment' }
                : { disposition: 'inline', content_id: a.contentId }),
            })),
          }),
      ...(Object.keys(wire.headers).length === 0 ? {} : { headers: { ...wire.headers } }),
    };
  }

  /** A mailbox as Cloudflare takes it. */
  private _addressOf(a: WireAddress): { address: string; name?: string } {
    return { address: a.address, ...(a.name === undefined ? {} : { name: a.name }) };
  }
}
