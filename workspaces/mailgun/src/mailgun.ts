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
  EMAIL_MAILGUN_BASE_URL,
  EmailMailgunConfig,
  type EmailMailgunOptions,
} from './config/mailgun.config.ts';

/** The setup of `EmailMailgun`: `.configure(...)`, `.attach()`. */
export class EmailMailgunSetup extends EmailSetup<EmailMailgun, EmailMailgunOptions> {}

/** The answer of `POST /v3/{domain}/messages`. */
interface MailgunAnswer {
  readonly id?: string;
  readonly message?: string;
}

/** The media type of an attachment without one. */
const OCTET_STREAM = 'application/octet-stream';

/**
 * Mailgun over its HTTP API (`POST /v3/{domain}/messages`, a multipart form), through `HttpClient`
 * of `@leyyo/http`, without the SDK: `EmailMailgun.configure(EMAIL_MAILGUN_CONFIG)` reads
 * `EMAIL_MAILGUN_*`, `.configure({ apiKey, domain })` takes the options. The application attaches
 * an http-client provider (`@leyyo/http-fetch`). Opening makes no call: a domain sending key can
 * read nothing else, so a wrong key shows at the first send and `ping` only checks that the
 * connection is open.
 */
export class EmailMailgun extends EmailBase<HttpClient, EmailMailgunOptions> {
  private _path = '';

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: EmailMailgunOptions): readonly EmailTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /** The setup of a Mailgun connection; `main` without a name. */
  static create(name?: string): EmailMailgunSetup {
    return new EmailMailgunSetup(
      name,
      (settings, n, _library, hooks) => new EmailMailgun(n, settings, hooks),
      EmailMailgunConfig,
    );
  }

  protected constructor(
    name: string,
    settings: EmailSettings<EmailMailgunOptions, EmailMailgunOptions>,
    hooks: HookSet<EmailHook> | undefined,
  ) {
    super('mailgun', name, settings, undefined, hooks);
  }

  protected open(): Promise<HttpClient> {
    const { apiKey, domain, baseUrl, callTimeoutMs } = this.resolved();
    const timeoutMs = callTimeoutMs ?? EMAIL_CALL_TIMEOUT_MS;
    this._path = `v3/${encodeURIComponent(domain)}/messages`;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'mailgun',
        baseUrl: baseUrl ?? EMAIL_MAILGUN_BASE_URL,
        // A third party: no correlation id, no baggage; only its own key.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        shouldSendToken: true,
        basicAuth: { user: 'api', password: apiKey },
        headers: { Accept: 'application/json' },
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
      // Mailgun needs a `to`; a message to cc or bcc only never reaches it.
      throw new EmailInvalidError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        field: 'to',
      });
    }
    const { body } = await native.post<MailgunAnswer | undefined>(this._path, this._formOf(wire), {
      signal,
      retry: false,
    });
    const id = body?.id?.replace(/^<|>$/g, '');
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
    // Mailgun's errors (`{ message }`, or plain text for 401) carry no name: the status tells.
    const status = e instanceof BaseError ? e.params['status'] : undefined;
    if (status === 404) {
      // The path holds only the domain: a domain Mailgun does not know (or of the other region).
      return EmailAuthenticationError;
    }
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** The multipart form of `POST /v3/{domain}/messages`. */
  private _formOf(wire: WireEmail): FormData {
    const form = new FormData();
    form.append('from', wire.from.formatted);
    for (const [field, list] of [
      ['to', wire.to],
      ['cc', wire.cc],
      ['bcc', wire.bcc],
    ] as const) {
      for (const a of list) {
        form.append(field, a.formatted);
      }
    }
    if (wire.subject !== undefined) {
      // With a template, the template's subject when missing.
      form.append('subject', wire.subject);
    }
    if (wire.template !== undefined) {
      form.append('template', wire.template.id);
      if (Object.keys(wire.template.data).length > 0) {
        form.append('t:variables', JSON.stringify(wire.template.data));
      }
    }
    if (wire.text !== undefined) {
      form.append('text', wire.text);
    }
    if (wire.html !== undefined) {
      form.append('html', wire.html);
    }
    if (wire.replyTo !== undefined) {
      form.append('h:Reply-To', wire.replyTo.formatted);
    }
    for (const [name, value] of Object.entries(wire.headers)) {
      form.append(`h:${name}`, value);
    }
    for (const tag of wire.tags) {
      form.append('o:tag', tag);
    }
    for (const a of wire.attachments) {
      // Mailgun refers to an inline file by its file name (`cid:<file name>`), so an inline image
      // is sent under its content id.
      const isInline = a.contentId !== undefined;
      form.append(isInline ? 'inline' : 'attachment', this._blobOf(a), a.contentId ?? a.filename);
    }
    return form;
  }

  /** The bytes of a file as a part of the form. */
  private _blobOf(a: WireAttachment): Blob {
    return new Blob([new Uint8Array(a.content)], { type: a.contentType ?? OCTET_STREAM });
  }
}
