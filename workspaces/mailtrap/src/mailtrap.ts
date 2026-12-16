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
  EMAIL_MAILTRAP_BASE_URL,
  EMAIL_MAILTRAP_SANDBOX_URL,
  EmailMailtrapConfig,
  type EmailMailtrapOptions,
} from './config/mailtrap.config.ts';

/** The setup of `EmailMailtrap`: `.configure(...)`, `.attach()`. */
export class EmailMailtrapSetup extends EmailSetup<EmailMailtrap, EmailMailtrapOptions> {}

/** A mailbox as Mailtrap takes it. */
interface MailtrapMailbox {
  readonly email: string;
  readonly name?: string;
}

/** The answer of `POST /api/send`. */
interface MailtrapAnswer {
  readonly success?: boolean;
  readonly message_ids?: readonly string[];
}

/**
 * Mailtrap over its sending API (`POST /api/send`) or its sandbox (`POST /api/send/{inboxId}`),
 * through `HttpClient` of `@leyyo/http`, without the SDK:
 * `EmailMailtrap.configure(EMAIL_MAILTRAP_CONFIG)` reads `EMAIL_MAILTRAP_*`,
 * `.configure({ apiToken })` takes the options. The application attaches an http-client provider
 * (`@leyyo/http-fetch`). Opening makes no call, so a wrong token shows at the first send and
 * `ping` only checks that the connection is open. Mailtrap keeps one category per message: the
 * first tag is sent as `category`, the others are dropped.
 */
export class EmailMailtrap extends EmailBase<HttpClient, EmailMailtrapOptions> {
  private _path = 'api/send';

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: EmailMailtrapOptions): readonly EmailTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /** The setup of a Mailtrap connection; `main` without a name. */
  static create(name?: string): EmailMailtrapSetup {
    return new EmailMailtrapSetup(
      name,
      (settings, n, _library, hooks) => new EmailMailtrap(n, settings, hooks),
      EmailMailtrapConfig,
    );
  }

  protected constructor(
    name: string,
    settings: EmailSettings<EmailMailtrapOptions, EmailMailtrapOptions>,
    hooks: HookSet<EmailHook> | undefined,
  ) {
    super('mailtrap', name, settings, undefined, hooks);
  }

  protected open(): Promise<HttpClient> {
    const { apiToken, inboxId, baseUrl, callTimeoutMs } = this.resolved();
    const timeoutMs = callTimeoutMs ?? EMAIL_CALL_TIMEOUT_MS;
    const isSandbox = inboxId !== undefined;
    this._path = isSandbox ? `api/send/${String(inboxId)}` : 'api/send';
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'mailtrap',
        baseUrl: baseUrl ?? (isSandbox ? EMAIL_MAILTRAP_SANDBOX_URL : EMAIL_MAILTRAP_BASE_URL),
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
    if (wire.to.length === 0) {
      // Mailtrap needs a `to`; a message to cc or bcc only never reaches it.
      throw new EmailInvalidError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        field: 'to',
      });
    }
    if (wire.template !== undefined && wire.subject !== undefined) {
      // The template renders the subject; Mailtrap refuses one next to it.
      throw new EmailInvalidError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        field: 'subject',
      });
    }
    const { body } = await native.post<MailtrapAnswer | undefined>(this._path, this._bodyOf(wire), {
      signal,
      retry: false,
    });
    const id = body?.message_ids?.[0];
    if (body?.success !== true || typeof id !== 'string' || id === '') {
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
    // Mailtrap's errors (`{ success: false, errors: ['...'] }`) are texts without a name: the
    // status tells.
    const status = e instanceof BaseError ? e.params['status'] : undefined;
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** The JSON body of `POST /api/send`. */
  private _bodyOf(wire: WireEmail): Record<string, unknown> {
    const [tag] = wire.tags;
    return {
      from: this._mailboxOf(wire.from),
      to: wire.to.map((a) => this._mailboxOf(a)),
      ...(wire.cc.length === 0 ? {} : { cc: wire.cc.map((a) => this._mailboxOf(a)) }),
      ...(wire.bcc.length === 0 ? {} : { bcc: wire.bcc.map((a) => this._mailboxOf(a)) }),
      ...(wire.replyTo === undefined ? {} : { reply_to: this._mailboxOf(wire.replyTo) }),
      ...(wire.subject === undefined ? {} : { subject: wire.subject }),
      ...(wire.text === undefined ? {} : { text: wire.text }),
      ...(wire.template === undefined
        ? {}
        : {
            template_uuid: wire.template.id,
            ...(Object.keys(wire.template.data).length === 0
              ? {}
              : { template_variables: wire.template.data }),
          }),
      ...(wire.html === undefined ? {} : { html: wire.html }),
      ...(wire.attachments.length === 0
        ? {}
        : {
            attachments: wire.attachments.map((a) => ({
              filename: a.filename,
              content: Buffer.from(a.content).toString('base64'),
              ...(a.contentType === undefined ? {} : { type: a.contentType }),
              ...(a.contentId === undefined
                ? { disposition: 'attachment' }
                : { disposition: 'inline', content_id: a.contentId }),
            })),
          }),
      ...(Object.keys(wire.headers).length === 0 ? {} : { headers: wire.headers }),
      // The category of a template is the template's own; Mailtrap refuses one next to it.
      ...(tag === undefined || wire.template !== undefined ? {} : { category: tag }),
    };
  }

  /** A mailbox as Mailtrap takes it: `{ email, name }`. */
  private _mailboxOf(a: WireAddress): MailtrapMailbox {
    return a.name === undefined ? { email: a.address } : { email: a.address, name: a.name };
  }
}
