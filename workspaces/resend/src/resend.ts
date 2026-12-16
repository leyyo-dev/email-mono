import { BaseError, type HookSet } from '@leyyo/core';
import {
  EMAIL_CALL_TIMEOUT_MS,
  EmailAuthenticationError,
  EmailBase,
  EmailInvalidError,
  EmailProviderError,
  EmailQuotaError,
  EmailSetup,
  EmailTimeoutError,
  EmailUnavailableError,
  type EmailErrorClass,
  type EmailHook,
  type EmailSent,
  type EmailSettings,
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
  EMAIL_RESEND_BASE_URL,
  EmailResendConfig,
  type EmailResendOptions,
} from './config/resend.config.ts';

/** The setup of `EmailResend`: `.configure(...)`, `.attach()`. */
export class EmailResendSetup extends EmailSetup<EmailResend, EmailResendOptions> {}

/** A tag of Resend: a name and a value. */
interface ResendTag {
  readonly name: string;
  readonly value: string;
}

/** The answer of `POST /emails`. */
interface ResendAnswer {
  readonly id?: string;
}

/** The error names of Resend (`name` of its error answer) that say more than the status. */
const NAMES: Readonly<Record<string, EmailErrorClass>> = {
  missing_api_key: EmailAuthenticationError,
  invalid_api_key: EmailAuthenticationError,
  restricted_api_key: EmailAuthenticationError,
  suspended_api_key: EmailAuthenticationError,
  invalid_permission: EmailAuthenticationError,
  rate_limit_exceeded: EmailQuotaError,
  daily_quota_exceeded: EmailQuotaError,
  monthly_quota_exceeded: EmailQuotaError,
  // 403, but a limit of the plan, not a credential.
  email_above_quota: EmailQuotaError,
  service_unavailable: EmailUnavailableError,
  dns_lookup_failed: EmailUnavailableError,
  application_error: EmailProviderError,
  internal_server_error: EmailProviderError,
};

/**
 * Resend over its HTTP API (`POST /emails`), through `HttpClient` of `@leyyo/http`, without the
 * SDK: `EmailResend.configure(EMAIL_RESEND_CONFIG)` reads `EMAIL_RESEND_*`,
 * `.configure({ apiKey })` takes the options. The application attaches an http-client provider
 * (`@leyyo/http-fetch`). Opening makes no call: a sending-only key can read nothing else, so a
 * wrong key shows at the first send and `ping` only checks that the connection is open.
 */
export class EmailResend extends EmailBase<HttpClient, EmailResendOptions> {
  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: EmailResendOptions): readonly EmailTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /** The setup of a Resend connection; `main` without a name. */
  static create(name?: string): EmailResendSetup {
    return new EmailResendSetup(
      name,
      (settings, n, _library, hooks) => new EmailResend(n, settings, hooks),
      EmailResendConfig,
    );
  }

  protected constructor(
    name: string,
    settings: EmailSettings<EmailResendOptions, EmailResendOptions>,
    hooks: HookSet<EmailHook> | undefined,
  ) {
    super('resend', name, settings, undefined, hooks);
  }

  protected open(): Promise<HttpClient> {
    const { apiKey, baseUrl, callTimeoutMs } = this.resolved();
    const timeoutMs = callTimeoutMs ?? EMAIL_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'resend',
        baseUrl: baseUrl ?? EMAIL_RESEND_BASE_URL,
        // A third party: no correlation id, no baggage; only its own key.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        shouldSendToken: true,
        tokenProvider: () => apiKey,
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
      // Resend needs a `to`; a message to cc or bcc only never reaches it.
      throw new EmailInvalidError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        field: 'to',
      });
    }
    const { body } = await native.post<ResendAnswer | undefined>('emails', this._bodyOf(wire), {
      signal,
      retry: false,
    });
    const id = body?.id;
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
    const name =
      typeof answer === 'object' && answer !== null && 'name' in answer ? answer.name : undefined;
    const byName = typeof name === 'string' ? NAMES[name] : undefined;
    if (byName !== undefined) {
      return byName;
    }
    // validation_error is 403 for a sender of a domain that is not verified (authentication), 422
    // or 400 for a message Resend refuses (rejected).
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    const answer = e instanceof BaseError ? e.sensitive['body'] : undefined;
    const name =
      typeof answer === 'object' && answer !== null && 'name' in answer ? answer.name : undefined;
    return typeof name === 'string' ? name : undefined;
  }

  /** The JSON body of `POST /emails`. */
  private _bodyOf(wire: WireEmail): Record<string, unknown> {
    const tags = wire.tags.map((t) => this._tagOf(t));
    return {
      from: wire.from.formatted,
      to: wire.to.map((a) => a.formatted),
      ...(wire.cc.length === 0 ? {} : { cc: wire.cc.map((a) => a.formatted) }),
      ...(wire.bcc.length === 0 ? {} : { bcc: wire.bcc.map((a) => a.formatted) }),
      ...(wire.replyTo === undefined ? {} : { reply_to: wire.replyTo.formatted }),
      ...(wire.subject === undefined ? {} : { subject: wire.subject }),
      ...(wire.html === undefined ? {} : { html: wire.html }),
      ...(wire.text === undefined ? {} : { text: wire.text }),
      // A published template of Resend, by its id or alias; the subject overrides its own.
      ...(wire.template === undefined
        ? {}
        : {
            template: {
              id: wire.template.id,
              ...(Object.keys(wire.template.data).length === 0
                ? {}
                : { variables: wire.template.data }),
            },
          }),
      ...(wire.attachments.length === 0
        ? {}
        : {
            attachments: wire.attachments.map((a) => ({
              filename: a.filename,
              content: Buffer.from(a.content).toString('base64'),
              ...(a.contentType === undefined ? {} : { content_type: a.contentType }),
              ...(a.contentId === undefined ? {} : { content_id: a.contentId }),
            })),
          }),
      ...(Object.keys(wire.headers).length === 0 ? {} : { headers: wire.headers }),
      ...(tags.length === 0 ? {} : { tags }),
    };
  }

  /** A tag as Resend takes it: `kind=receipt` is the name and the value, `rental` is `rental=true`. */
  private _tagOf(tag: string): ResendTag {
    const at = tag.indexOf('=');
    return at === -1
      ? { name: tag, value: 'true' }
      : { name: tag.slice(0, at), value: tag.slice(at + 1) };
  }
}
