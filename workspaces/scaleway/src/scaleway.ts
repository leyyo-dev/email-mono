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
  EMAIL_SCALEWAY_BASE_URL,
  EMAIL_SCALEWAY_MAX_ATTACHMENT_BYTES,
  EMAIL_SCALEWAY_REGION,
  EmailScalewayConfig,
  type EmailScalewayOptions,
} from './config/scaleway.config.ts';

/** The setup of `EmailScaleway`: `.configure(...)`, `.attach()`. */
export class EmailScalewaySetup extends EmailSetup<EmailScaleway, EmailScalewayOptions> {}

/** The answer of `POST .../emails`: one email per recipient, one Message-ID for all. */
interface CreateEmailAnswer {
  readonly emails?: readonly { readonly id?: unknown; readonly message_id?: unknown }[];
}

/** A region of Scaleway: nothing that could leave the path. */
const REGION = /^[a-z]{2}-[a-z]{3}$/;

/** The media type of an attachment without one; Scaleway needs one. */
const OCTET_STREAM = 'application/octet-stream';

/** The `type` of Scaleway's errors that says more than the status. */
const TYPES: Readonly<Record<string, EmailErrorClass>> = {
  denied_authentication: EmailAuthenticationError,
  permissions_denied: EmailAuthenticationError,
  quotas_exceeded: EmailQuotaError,
  invalid_arguments: EmailRejectedError,
  transient_state: EmailUnavailableError,
};

/**
 * Scaleway Transactional Email over its REST API
 * (`POST /transactional-email/v1alpha1/regions/{region}/emails`), through `HttpClient` of
 * `@leyyo/http`, without the SDK: the secret key in `X-Auth-Token`.
 * `EmailScaleway.configure(EMAIL_SCALEWAY_CONFIG)` reads `EMAIL_SCALEWAY_*`,
 * `.configure({ secretKey, projectId, from })` takes the options. The application attaches an
 * http-client provider (`@leyyo/http-fetch`).
 *
 * The reply-to address goes as a `Reply-To` header; inline images arrive as ordinary attachments
 * (Scaleway has no content id); tags are dropped (none). Opening makes no call.
 */
export class EmailScaleway extends EmailBase<HttpClient, EmailScalewayOptions> {
  private _path = '';
  private _projectId = '';

  /** The setup of a Scaleway connection; `main` without a name. */
  static create(name?: string): EmailScalewaySetup {
    return new EmailScalewaySetup(
      name,
      (settings, n, _library, hooks) => new EmailScaleway(n, settings, hooks),
      EmailScalewayConfig,
    );
  }

  protected constructor(
    name: string,
    settings: EmailSettings<EmailScalewayOptions, EmailScalewayOptions>,
    hooks: HookSet<EmailHook> | undefined,
  ) {
    super('scaleway', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: EmailScalewayOptions): readonly EmailTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /**
   * Creates the client; makes no call (a key allowed only to send may read nothing else).
   * @throws {DeveloperError} `leyyo.email.scaleway.invalid-region`.
   */
  protected open(): Promise<HttpClient> {
    const { secretKey, projectId, region, baseUrl, callTimeoutMs } = this.resolved();
    const given = region ?? EMAIL_SCALEWAY_REGION;
    if (!REGION.test(given)) {
      throw new DeveloperError(
        'leyyo.email.scaleway.invalid-region',
        'The region of a Scaleway e-mail connection is a region of Scaleway',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The region is a part of the path of the API; Transactional Email runs in fr-par.',
          fix: 'Give a region such as EMAIL_SCALEWAY_REGION=fr-par, or leave it out.',
        },
      );
    }
    this._path = `transactional-email/v1alpha1/regions/${given}/emails`;
    this._projectId = projectId;
    const timeoutMs = callTimeoutMs ?? EMAIL_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'scaleway',
        baseUrl: baseUrl ?? EMAIL_SCALEWAY_BASE_URL,
        // A third party: no correlation id, no baggage, no bearer token; its own header only.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        shouldSendToken: false,
        headers: { 'X-Auth-Token': secretKey },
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
    const bytes = wire.attachments.reduce((sum, a) => sum + a.content.byteLength, 0);
    if (bytes > EMAIL_SCALEWAY_MAX_ATTACHMENT_BYTES) {
      throw new EmailInvalidError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        field: 'attachments',
      });
    }
    const { body } = await native.post<CreateEmailAnswer | undefined>(
      this._path,
      this._bodyOf(wire),
      { signal, retry: false },
    );
    const [first] = body?.emails ?? [];
    const id =
      typeof first?.message_id === 'string' && first.message_id !== ''
        ? first.message_id
        : first?.id;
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
    const type =
      typeof answer === 'object' && answer !== null && 'type' in answer ? answer.type : undefined;
    const byType = typeof type === 'string' ? TYPES[type] : undefined;
    if (byType !== undefined) {
      return byType;
    }
    const status = e.params['status'];
    if (status === 404) {
      // The project or the region is not the domain's: a setup problem.
      return EmailAuthenticationError;
    }
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  /** The body of `POST .../emails`. */
  private _bodyOf(wire: WireContentEmail): Record<string, unknown> {
    const headers = Object.entries(wire.headers).map(([key, value]) => ({ key, value }));
    if (wire.replyTo !== undefined) {
      headers.push({ key: 'Reply-To', value: wire.replyTo.formatted });
    }
    return {
      from: this._addressOf(wire.from),
      ...(wire.to.length === 0 ? {} : { to: wire.to.map((a) => this._addressOf(a)) }),
      ...(wire.cc.length === 0 ? {} : { cc: wire.cc.map((a) => this._addressOf(a)) }),
      ...(wire.bcc.length === 0 ? {} : { bcc: wire.bcc.map((a) => this._addressOf(a)) }),
      subject: wire.subject,
      // Both fields are required by the API; the one the message lacks is empty.
      text: wire.text ?? '',
      html: wire.html ?? '',
      project_id: this._projectId,
      ...(wire.attachments.length === 0
        ? {}
        : {
            attachments: wire.attachments.map((a) => ({
              name: a.filename,
              type: a.contentType ?? OCTET_STREAM,
              content: Buffer.from(a.content).toString('base64'),
            })),
          }),
      ...(headers.length === 0 ? {} : { additional_headers: headers }),
    };
  }

  /** A mailbox as Scaleway takes it. */
  private _addressOf(a: WireAddress): { email: string; name?: string } {
    return { email: a.address, ...(a.name === undefined ? {} : { name: a.name }) };
  }
}
