import { BaseError, type HookSet } from '@leyyo/core';
import {
  EMAIL_CALL_TIMEOUT_MS,
  EmailAuthenticationError,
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
  EMAIL_SENDGRID_BASE_URL,
  EmailSendgridConfig,
  type EmailSendgridOptions,
} from './config/sendgrid.config.ts';

/** The setup of `EmailSendgrid`: `.configure(...)`, `.attach()`. */
export class EmailSendgridSetup extends EmailSetup<EmailSendgrid, EmailSendgridOptions> {}

/** A mailbox of SendGrid's JSON. */
interface SendgridAddress {
  readonly email: string;
  readonly name?: string;
}

/** The answer of `GET /v3/scopes`. */
interface SendgridScopes {
  readonly scopes?: readonly string[];
}

/** How long the check of the key at connect may take when the options give none. */
const CONNECT_TIMEOUT_MS = 10_000;

/** The scope a key needs to send. */
const SEND_SCOPE = 'mail.send';

/**
 * SendGrid over its v3 API (`POST /v3/mail/send`), through `HttpClient` of `@leyyo/http`, without
 * the SDK: `EmailSendgrid.configure(EMAIL_SENDGRID_CONFIG)` reads `EMAIL_SENDGRID_*`,
 * `.configure({ apiKey })` takes the options. The application attaches an http-client provider
 * (`@leyyo/http-fetch`). Opening reads the scopes of the key (`GET /v3/scopes`, free) and refuses a
 * key without `mail.send`; `ping` reads them again. One personalization per message: every
 * recipient gets the same message; an address is sent once, in the first of `to`, `cc`, `bcc` it
 * is in, since SendGrid refuses one twice.
 */
export class EmailSendgrid extends EmailBase<HttpClient, EmailSendgridOptions> {
  /** The setup of a SendGrid connection; `main` without a name. */
  static create(name?: string): EmailSendgridSetup {
    return new EmailSendgridSetup(
      name,
      (settings, n, _library, hooks) => new EmailSendgrid(n, settings, hooks),
      EmailSendgridConfig,
    );
  }

  protected constructor(
    name: string,
    settings: EmailSettings<EmailSendgridOptions, EmailSendgridOptions>,
    hooks: HookSet<EmailHook> | undefined,
  ) {
    super('sendgrid', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: EmailSendgridOptions): readonly EmailTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client and checks the key within the connect limit.
   * @throws {EmailAuthenticationError} for a key without `mail.send`, and the other error classes.
   */
  protected async open(): Promise<HttpClient> {
    const { apiKey, baseUrl, connectTimeoutMs, callTimeoutMs } = this.resolved();
    const timeoutMs = callTimeoutMs ?? EMAIL_CALL_TIMEOUT_MS;
    const client = new HttpClient({
      ...this.insecureOption(),
      name: 'sendgrid',
      baseUrl: baseUrl ?? EMAIL_SENDGRID_BASE_URL,
      // A third party: no correlation id, no baggage; only its own key.
      shouldSendCorrelationId: false,
      shouldPropagate: false,
      shouldSendToken: true,
      tokenProvider: () => apiKey,
      // 0 leaves the time to the client's provider.
      ...(timeoutMs === 0 ? {} : { timeoutMs }),
    });
    const connectMs = connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
    await this._checkScopes(client, connectMs === 0 ? {} : { timeoutMs: connectMs }, 'connect');
    return client;
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own.
    return Promise.resolve();
  }

  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    await this._checkScopes(native, { signal }, 'ping');
  }

  protected async deliver(
    native: HttpClient,
    wire: WireEmail,
    signal: AbortSignal,
  ): Promise<EmailSent> {
    if (wire.to.length === 0) {
      // A personalization of SendGrid needs a `to`; a message to cc or bcc only never reaches it.
      throw new EmailInvalidError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        field: 'to',
      });
    }
    const { headers } = await native.post('v3/mail/send', this._bodyOf(wire), {
      signal,
      retry: false,
    });
    const id = headers['x-message-id'];
    if (id === undefined || id === '') {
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
    // SendGrid's errors (`{ errors: [{ message, field }] }`) carry no name: the status tells. 403 is
    // a key without access or a sender that is not verified, 413 a message too large.
    const status = e instanceof BaseError ? e.params['status'] : undefined;
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /**
   * Reads the scopes of the key.
   * @throws {EmailAuthenticationError} when they lack `mail.send`.
   */
  private async _checkScopes(
    client: HttpClient,
    options: { readonly timeoutMs?: number; readonly signal?: AbortSignal },
    op: string,
  ): Promise<void> {
    const { body } = await client.get<SendgridScopes | undefined>('v3/scopes', {
      ...options,
      retry: false,
    });
    if (!(body?.scopes ?? []).includes(SEND_SCOPE)) {
      throw new EmailAuthenticationError({ connection: this.name, driver: this.tech, op });
    }
  }

  /** The JSON body of `POST /v3/mail/send`. */
  private _bodyOf(wire: WireEmail): Record<string, unknown> {
    const seen = new Set<string>();
    const [to, cc, bcc] = [wire.to, wire.cc, wire.bcc].map((list) =>
      list
        .filter((a) => {
          const key = a.address.toLowerCase();
          const isNew = !seen.has(key);
          seen.add(key);
          return isNew;
        })
        .map((a) => this._addressOf(a)),
    );
    const content = [
      ...(wire.text === undefined ? [] : [{ type: 'text/plain', value: wire.text }]),
      ...(wire.html === undefined ? [] : [{ type: 'text/html', value: wire.html }]),
    ];
    return {
      personalizations: [
        {
          to,
          ...(cc === undefined || cc.length === 0 ? {} : { cc }),
          ...(bcc === undefined || bcc.length === 0 ? {} : { bcc }),
          ...(wire.template === undefined ? {} : { dynamic_template_data: wire.template.data }),
        },
      ],
      from: this._addressOf(wire.from),
      ...(wire.replyTo === undefined ? {} : { reply_to: this._addressOf(wire.replyTo) }),
      ...(wire.subject === undefined ? {} : { subject: wire.subject }),
      // A dynamic template renders the content; its own subject wins over the message's.
      ...(wire.template === undefined ? { content } : { template_id: wire.template.id }),
      ...(wire.attachments.length === 0
        ? {}
        : {
            attachments: wire.attachments.map((a) => ({
              content: Buffer.from(a.content).toString('base64'),
              filename: a.filename,
              ...(a.contentType === undefined ? {} : { type: a.contentType }),
              ...(a.contentId === undefined
                ? { disposition: 'attachment' }
                : { disposition: 'inline', content_id: a.contentId }),
            })),
          }),
      ...(Object.keys(wire.headers).length === 0 ? {} : { headers: wire.headers }),
      ...(wire.tags.length === 0 ? {} : { categories: wire.tags }),
    };
  }

  /** A mailbox as SendGrid takes it. */
  private _addressOf(address: WireAddress): SendgridAddress {
    return address.name === undefined
      ? { email: address.address }
      : { email: address.address, name: address.name };
  }
}
