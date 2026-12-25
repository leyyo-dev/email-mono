import { BaseError, DeveloperError, networkErrors, type HookSet } from '@leyyo/core';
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
  type TokenProvider,
} from '@leyyo/http';
import { azureCredentials } from '@leyyo/cloud-azure';
import {
  EMAIL_AZURE_GRAPH_URL,
  EMAIL_AZURE_MAX_ATTACHMENT_BYTES,
  EMAIL_AZURE_SCOPE,
  EmailAzureConfig,
  type EmailAzureOptions,
} from './config/azure.config.ts';

/** The setup of `EmailAzure`: `.configure(...)`, `.attach()`. */
export class EmailAzureSetup extends EmailSetup<EmailAzure, EmailAzureOptions> {}

/** A mailbox as Graph takes it (`recipient`). */
interface GraphRecipient {
  readonly emailAddress: { readonly address: string; readonly name?: string };
}

/** How long the first token may take at connect when the options give none. */
const CONNECT_TIMEOUT_MS = 10_000;

/** The media type of an attachment without one. */
const OCTET_STREAM = 'application/octet-stream';

/** A tenant: its id (a GUID) or one of its domains; nothing that could leave the path. */
const TENANT = /^[A-Za-z0-9][A-Za-z0-9.-]*$/;

/** The only headers Graph takes on a message it sends: custom ones, `X-...`. */
const CUSTOM_HEADER = /^x-/i;

/** The errors of `@azure/identity` when it gets no token, by their names. */
const IDENTITY_ERRORS: ReadonlySet<string> = new Set([
  'AuthenticationError',
  'AggregateAuthenticationError',
  'CredentialUnavailableError',
  'AuthenticationRequiredError',
]);

/** The error codes of Graph (`error.code` of its answer) that say more than the status. */
const CODES: Readonly<Record<string, EmailErrorClass>> = {
  // The application lacks Mail.Send, or an application access policy keeps it from the mailbox.
  ErrorAccessDenied: EmailAuthenticationError,
  AccessDenied: EmailAuthenticationError,
  Authorization_RequestDenied: EmailAuthenticationError,
  InvalidAuthenticationToken: EmailAuthenticationError,
  ErrorSendAsDenied: EmailAuthenticationError,
  // The mailbox of the URL does not exist, or has no Exchange Online mailbox.
  ErrorInvalidUser: EmailAuthenticationError,
  MailboxNotEnabledForRESTAPI: EmailAuthenticationError,
  ErrorInvalidRecipients: EmailRejectedError,
  ErrorMessageSizeExceeded: EmailRejectedError,
  ErrorQuotaExceeded: EmailQuotaError,
  ApplicationThrottled: EmailQuotaError,
  TooManyRequests: EmailQuotaError,
  ErrorServerBusy: EmailUnavailableError,
  ServiceNotAvailable: EmailUnavailableError,
  generalException: EmailProviderError,
};

/**
 * Microsoft 365 (Exchange Online) over Microsoft Graph (`POST users/{mailbox}/sendMail`), through
 * `HttpClient` of `@leyyo/http`, without the SDK, with an application token of Entra ID (the
 * credentials of `@leyyo/cloud-azure`, scope `https://graph.microsoft.com/.default`):
 * `EmailAzure.configure(EMAIL_AZURE_CONFIG)` reads `EMAIL_AZURE_*`,
 * `.configure({ tenantId, clientId, clientSecret, from })` or
 * `.configure({ managedIdentityClientId, from })` takes the options. The application
 * attaches an http-client provider (`@leyyo/http-fetch`) and grants the app `Mail.Send`.
 *
 * The sender of a message is the mailbox it is sent from: the URL names `wire.from.address`, so a
 * message with its own `from` is sent from that mailbox, as far as the tenant's application access
 * policy allows. Opening takes the first token (a wrong tenant, client or secret stops the start);
 * `ping` asks the token provider again, which renews the token when it is due.
 */
export class EmailAzure extends EmailBase<HttpClient, EmailAzureOptions> {
  private readonly _tokens = new WeakMap<HttpClient, TokenProvider>();
  private _saveToSentItems = false;

  /** The setup of a Microsoft Graph connection; `main` without a name. */
  static create(name?: string): EmailAzureSetup {
    return new EmailAzureSetup(
      name,
      (settings, n, _library, hooks) => new EmailAzure(n, settings, hooks),
      EmailAzureConfig,
    );
  }

  protected constructor(
    name: string,
    settings: EmailSettings<EmailAzureOptions, EmailAzureOptions>,
    hooks: HookSet<EmailHook> | undefined,
  ) {
    super('azure', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: EmailAzureOptions): readonly EmailTransport[] {
    return options.graphUrl === undefined ? [] : [{ address: options.graphUrl }];
  }

  /**
   * Creates the client of Graph with the token of Entra ID (`@leyyo/cloud-azure`) and takes the
   * first token within the connect limit.
   * @throws {DeveloperError} `leyyo.email.azure.invalid-tenant`; `leyyo.cloud.azure.*` when the
   * credential options don't fit together.
   */
  protected async open(): Promise<HttpClient> {
    const options = this.resolved();
    const { tenantId, connectTimeoutMs, callTimeoutMs } = options;
    if (tenantId !== undefined && !TENANT.test(tenantId)) {
      throw new DeveloperError(
        'leyyo.email.azure.invalid-tenant',
        'The tenant of an Azure e-mail connection is its id or one of its domains',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The tenant is a part of the address of the token endpoint of Entra ID; it is the directory (tenant) id of the app registration, or a domain of the tenant.',
          fix: 'Give the directory (tenant) id from the overview of the app registration: EMAIL_AZURE_TENANT_ID=00000000-0000-0000-0000-000000000000.',
        },
      );
    }
    const token = azureCredentials.bearerOf(
      azureCredentials.credentialOf(options),
      EMAIL_AZURE_SCOPE,
    );
    const timeoutMs = callTimeoutMs ?? EMAIL_CALL_TIMEOUT_MS;
    const client = new HttpClient({
      ...this.insecureOption(),
      name: 'azure',
      baseUrl: options.graphUrl ?? EMAIL_AZURE_GRAPH_URL,
      // A third party: no correlation id, no baggage; only the token of Entra ID.
      shouldSendCorrelationId: false,
      shouldPropagate: false,
      shouldSendToken: true,
      tokenProvider: this.preparedToken(token),
      // 0 leaves the time to the client's provider.
      ...(timeoutMs === 0 ? {} : { timeoutMs }),
    });
    await this._limited(token, connectTimeoutMs ?? CONNECT_TIMEOUT_MS);
    this._tokens.set(client, token);
    this._saveToSentItems = options.saveToSentItems ?? false;
    return client;
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own; its token goes with it.
    return Promise.resolve();
  }

  protected override async pingServer(native: HttpClient, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    // The kept token, or a new one when it is due: Graph has no call every Mail.Send app may make.
    await this._tokens.get(native)?.();
  }

  protected async deliver(
    native: HttpClient,
    wire: WireEmail,
    signal: AbortSignal,
  ): Promise<EmailSent> {
    this.refuseTemplate(wire);
    this._checkHeaders(wire);
    this._checkSize(wire);
    const path = `users/${this._mailboxOf(wire.from.address)}/sendMail`;
    const { headers } = await native.post<undefined>(
      path,
      { message: this._messageOf(wire), saveToSentItems: this._saveToSentItems },
      { signal, retry: false },
    );
    // 202 without a body: the id of Graph's request is the only id there is.
    const id = headers['request-id'] ?? headers['client-request-id'];
    if (id === undefined || id === '') {
      throw new EmailProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    return { messageId: id, accepted: wire.recipients };
  }

  protected errorClassOf(e: unknown): EmailErrorClass | undefined {
    // Entra ID could not be reached by @azure/identity.
    const name = this._nameOf(e);
    if (
      (IDENTITY_ERRORS.has(name) || name === 'RestError') &&
      networkErrors.codeOf(e) !== undefined
    ) {
      return EmailUnavailableError;
    }
    // Entra ID refused the client (a wrong secret, an unknown tenant or client: AADSTS...), or no
    // credential of the chain is there.
    if (IDENTITY_ERRORS.has(name)) {
      return EmailAuthenticationError;
    }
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
    const byCode = CODES[this._codeOf(e.sensitive['body']) ?? ''];
    if (byCode !== undefined) {
      return byCode;
    }
    const status = e.params['status'];
    if (status === 404) {
      // The mailbox of the URL is not in the tenant: a setup problem, not this message.
      return EmailAuthenticationError;
    }
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    return e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
  }

  /** The name of an error of `@azure/identity`, `''` for anything else. */
  private _nameOf(e: unknown): string {
    return e instanceof Error ? e.name : '';
  }

  /** `error.code` of Graph's error answer, `{ error: { code, message } }`. */
  private _codeOf(answer: unknown): string | undefined {
    if (typeof answer !== 'object' || answer === null || !('error' in answer)) {
      return undefined;
    }
    const { error } = answer;
    if (typeof error !== 'object' || error === null || !('code' in error)) {
      return undefined;
    }
    return typeof error.code === 'string' ? error.code : undefined;
  }

  /**
   * Runs the first token request within `limitMs` (`0` for no limit).
   * @throws {EmailTimeoutError} when it takes longer.
   */
  private async _limited(token: TokenProvider, limitMs: number): Promise<void> {
    const running = Promise.resolve(token());
    if (limitMs === 0) {
      await running;
      return;
    }
    // A late failure, after the limit, is not left unhandled.
    running.catch(() => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new EmailTimeoutError({ connection: this.name, driver: this.tech, op: 'connect' }));
      }, limitMs);
    });
    try {
      await Promise.race([running, expired]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Graph takes only custom headers (`X-...`) on a message it sends.
   * @throws {EmailInvalidError} `field: 'headers'`.
   */
  private _checkHeaders(wire: WireEmail): void {
    if (Object.keys(wire.headers).some((h) => !CUSTOM_HEADER.test(h))) {
      throw new EmailInvalidError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        field: 'headers',
      });
    }
  }

  /**
   * The files of one `sendMail` request are at most `EMAIL_AZURE_MAX_ATTACHMENT_BYTES` in all.
   * @throws {EmailInvalidError} `field: 'attachments'`.
   */
  private _checkSize(wire: WireEmail): void {
    const bytes = wire.attachments.reduce((sum, a) => sum + a.content.byteLength, 0);
    if (bytes > EMAIL_AZURE_MAX_ATTACHMENT_BYTES) {
      throw new EmailInvalidError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        field: 'attachments',
      });
    }
  }

  /** The mailbox as a segment of the path: encoded, its `@` kept as Graph's examples write it. */
  private _mailboxOf(address: string): string {
    return encodeURIComponent(address).replace('%40', '@');
  }

  /** The `message` of `sendMail`. */
  private _messageOf(wire: WireContentEmail): Record<string, unknown> {
    const headers = Object.entries(wire.headers).map(([name, value]) => ({ name, value }));
    return {
      subject: wire.subject,
      // Graph takes one body: the HTML when there is one, the text otherwise.
      body:
        wire.html === undefined
          ? { contentType: 'Text', content: wire.text ?? '' }
          : { contentType: 'HTML', content: wire.html },
      from: this._recipientOf(wire.from),
      toRecipients: wire.to.map((a) => this._recipientOf(a)),
      ...(wire.cc.length === 0 ? {} : { ccRecipients: wire.cc.map((a) => this._recipientOf(a)) }),
      ...(wire.bcc.length === 0
        ? {}
        : { bccRecipients: wire.bcc.map((a) => this._recipientOf(a)) }),
      ...(wire.replyTo === undefined ? {} : { replyTo: [this._recipientOf(wire.replyTo)] }),
      ...(headers.length === 0 ? {} : { internetMessageHeaders: headers }),
      ...(wire.attachments.length === 0
        ? {}
        : {
            attachments: wire.attachments.map((a) => ({
              '@odata.type': '#microsoft.graph.fileAttachment',
              name: a.filename,
              contentType: a.contentType ?? OCTET_STREAM,
              contentBytes: Buffer.from(a.content).toString('base64'),
              ...(a.contentId === undefined ? {} : { isInline: true, contentId: a.contentId }),
            })),
          }),
      ...(wire.tags.length === 0 ? {} : { categories: [...wire.tags] }),
    };
  }

  /** A mailbox as Graph takes it. */
  private _recipientOf(address: WireAddress): GraphRecipient {
    return {
      emailAddress: {
        address: address.address,
        ...(address.name === undefined ? {} : { name: address.name }),
      },
    };
  }
}
