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
  type EmailTransport,
} from '@leyyo/email';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import {
  EMAIL_BREVO_BASE_URL,
  EmailBrevoConfig,
  type EmailBrevoOptions,
} from './config/brevo.config.ts';

/** The setup of `EmailBrevo`: `.configure(...)`, `.attach()`. */
export class EmailBrevoSetup extends EmailSetup<EmailBrevo, EmailBrevoOptions> {}

/** A mailbox as Brevo takes it. */
interface BrevoMailbox {
  readonly email: string;
  readonly name?: string;
}

/** The answer of `POST /v3/smtp/email`. */
interface BrevoAnswer {
  readonly messageId?: string;
}

/** How long the check of the key at connect may take when the options give none. */
const CONNECT_TIMEOUT_MS = 10_000;

/** The error codes of Brevo (`code` of its error answer) that say more than the status. */
const CODES: Readonly<Record<string, EmailErrorClass>> = {
  unauthorized: EmailAuthenticationError,
  permission_denied: EmailAuthenticationError,
  account_under_validation: EmailAuthenticationError,
  not_enough_credits: EmailQuotaError,
  'Insufficient credits': EmailQuotaError,
  invalid_parameter: EmailRejectedError,
  missing_parameter: EmailRejectedError,
  unprocessable_entity: EmailRejectedError,
  duplicate_request: EmailRejectedError,
};

/**
 * Brevo (formerly Sendinblue) over its HTTP API (`POST /v3/smtp/email`), through `HttpClient` of
 * `@leyyo/http`, without the SDK: `EmailBrevo.configure(EMAIL_BREVO_CONFIG)` reads `EMAIL_BREVO_*`,
 * `.configure({ apiKey })` takes the options. The application attaches an http-client provider
 * (`@leyyo/http-fetch`). Opening reads the account of the key (`GET /v3/account`, free); `ping`
 * reads it again.
 */
export class EmailBrevo extends EmailBase<HttpClient, EmailBrevoOptions> {
  /** The setup of a Brevo connection; `main` without a name. */
  static create(name?: string): EmailBrevoSetup {
    return new EmailBrevoSetup(
      name,
      (settings, n, _library, hooks) => new EmailBrevo(n, settings, hooks),
      EmailBrevoConfig,
    );
  }

  protected constructor(
    name: string,
    settings: EmailSettings<EmailBrevoOptions, EmailBrevoOptions>,
    hooks: HookSet<EmailHook> | undefined,
  ) {
    super('brevo', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: EmailBrevoOptions): readonly EmailTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /** Creates the client and checks the key within the connect limit. */
  protected async open(): Promise<HttpClient> {
    const { apiKey, baseUrl, connectTimeoutMs, callTimeoutMs } = this.resolved();
    const timeoutMs = callTimeoutMs ?? EMAIL_CALL_TIMEOUT_MS;
    const client = new HttpClient({
      ...this.insecureOption(),
      name: 'brevo',
      baseUrl: baseUrl ?? EMAIL_BREVO_BASE_URL,
      // A third party: no correlation id, no baggage, no bearer token; its own header only.
      shouldSendCorrelationId: false,
      shouldPropagate: false,
      shouldSendToken: false,
      headers: { 'api-key': apiKey, Accept: 'application/json' },
      // 0 leaves the time to the client's provider.
      ...(timeoutMs === 0 ? {} : { timeoutMs }),
    });
    const connectMs = connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
    await client.get('v3/account', {
      ...(connectMs === 0 ? {} : { timeoutMs: connectMs }),
      retry: false,
    });
    return client;
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    await native.get('v3/account', { signal, retry: false });
  }

  protected async deliver(
    native: HttpClient,
    wire: WireEmail,
    signal: AbortSignal,
  ): Promise<EmailSent> {
    if (wire.to.length === 0) {
      // Brevo needs a `to`; a message to cc or bcc only never reaches it.
      throw new EmailInvalidError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        field: 'to',
      });
    }
    const { body } = await native.post<BrevoAnswer | undefined>(
      'v3/smtp/email',
      this._bodyOf(wire),
      { signal, retry: false },
    );
    const id = body?.messageId;
    if (typeof id !== 'string' || id === '') {
      throw new EmailProviderError({ connection: this.name, driver: this.tech, op: 'send' });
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
      typeof answer === 'object' && answer !== null && 'code' in answer ? answer.code : undefined;
    const byCode = typeof code === 'string' ? CODES[code] : undefined;
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    const answer = e instanceof BaseError ? e.sensitive['body'] : undefined;
    const code =
      typeof answer === 'object' && answer !== null && 'code' in answer ? answer.code : undefined;
    return typeof code === 'string' ? code : undefined;
  }

  /** The JSON body of `POST /v3/smtp/email`. */
  private _bodyOf(wire: WireEmail): Record<string, unknown> {
    return {
      sender: this._mailboxOf(wire.from),
      to: wire.to.map((a) => this._mailboxOf(a)),
      ...(wire.cc.length === 0 ? {} : { cc: wire.cc.map((a) => this._mailboxOf(a)) }),
      ...(wire.bcc.length === 0 ? {} : { bcc: wire.bcc.map((a) => this._mailboxOf(a)) }),
      ...(wire.replyTo === undefined ? {} : { replyTo: this._mailboxOf(wire.replyTo) }),
      ...(wire.subject === undefined ? {} : { subject: wire.subject }),
      ...(wire.html === undefined ? {} : { htmlContent: wire.html }),
      // A template of Brevo by its numeric id; the subject overrides its own.
      ...(wire.template === undefined
        ? {}
        : {
            templateId: this.numericTemplateId(wire.template),
            ...(Object.keys(wire.template.data).length === 0 ? {} : { params: wire.template.data }),
          }),
      ...(wire.text === undefined ? {} : { textContent: wire.text }),
      ...(wire.attachments.length === 0
        ? {}
        : {
            // Brevo takes a name and the content only: the type comes from the file's extension,
            // and there is no content id for an inline image.
            attachment: wire.attachments.map((a) => ({
              name: a.filename,
              content: Buffer.from(a.content).toString('base64'),
            })),
          }),
      ...(Object.keys(wire.headers).length === 0 ? {} : { headers: wire.headers }),
      ...(wire.tags.length === 0 ? {} : { tags: wire.tags }),
    };
  }

  /** A mailbox as Brevo takes it: `{ email, name }`. */
  private _mailboxOf(a: WireAddress): BrevoMailbox {
    return a.name === undefined ? { email: a.address } : { email: a.address, name: a.name };
  }
}
