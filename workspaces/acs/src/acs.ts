import { BaseError, DeveloperError, networkErrors, type HookSet } from '@leyyo/core';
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
import { azureHmacSigner, parseAzureConnectionString } from '@leyyo/http-signers';
import { azureCredentials } from '@leyyo/cloud-azure';
import {
  EMAIL_ACS_API_VERSION,
  EMAIL_ACS_MAX_ATTACHMENT_BYTES,
  EMAIL_ACS_MAX_RECIPIENTS,
  EMAIL_ACS_SCOPE,
  EmailAcsConfig,
  type EmailAcsOptions,
} from './config/acs.config.ts';

/**
 * The native client: an `HttpClient` of `@leyyo/http` on the endpoint of the resource, that signs
 * with the access key (HMAC-SHA256) or sends the Entra ID token.
 */
export type EmailAcsNative = HttpClient;

/** The setup of `EmailAcs`: `.configure(...)`, `.attach()`. */
export class EmailAcsSetup extends EmailSetup<EmailAcs, EmailAcsOptions> {}

/** A mailbox as ACS takes it (`EmailAddress`). */
interface AcsAddress {
  readonly address: string;
  readonly displayName?: string;
}

/** How long the first Entra ID token may take at connect when the options give none. */
const CONNECT_TIMEOUT_MS = 10_000;

/** The media type of an attachment without one; ACS needs one. */
const OCTET_STREAM = 'application/octet-stream';

/** The answer of `emails:send`: the id of the send's operation. */
interface SendAnswer {
  readonly id?: unknown;
}

/** The errors of `@azure/identity` when it gets no token, by their names. */
const IDENTITY_ERRORS: ReadonlySet<string> = new Set([
  'AuthenticationError',
  'AggregateAuthenticationError',
  'CredentialUnavailableError',
  'AuthenticationRequiredError',
]);

/** A tenant: its id (a GUID) or one of its domains; nothing that could leave the path. */
const TENANT = /^[A-Za-z0-9][A-Za-z0-9.-]*$/;

/** The error codes of ACS (`error.code`, `x-ms-error-code`) that say more than the status. */
const CODES: Readonly<Record<string, EmailErrorClass>> = {
  Denied: EmailAuthenticationError,
  Unauthorized: EmailAuthenticationError,
  Forbidden: EmailAuthenticationError,
  InvalidSenderUserName: EmailAuthenticationError,
  DomainNotLinked: EmailAuthenticationError,
  TooManyRequests: EmailQuotaError,
  ServiceUnavailable: EmailUnavailableError,
  InternalServerError: EmailProviderError,
};

/**
 * Azure Communication Services Email over `POST {endpoint}/emails:send` of its REST API, through
 * `HttpClient` of `@leyyo/http`, without the SDK: the access key signs every request with
 * HMAC-SHA256 (`azureHmacSigner` of `@leyyo/http-signers`, the client's `signer`); with Entra ID,
 * the token of `@leyyo/cloud-azure` (`bearerOf` on `credentialOf`) is the client's
 * `tokenProvider`. A client has one of them, picked by the options.
 * `EmailAcs.configure(EMAIL_ACS_CONFIG)` reads `EMAIL_ACS_*`, `.configure({ connectionString, from })`
 * or `.configure({ endpoint, managedIdentityClientId, from })` takes the options. The application attaches an http-client
 * provider (`@leyyo/http-fetch`).
 *
 * ACS answers `202` with the id of the send's operation; the driver returns it and never polls the
 * operation (the status is in Azure Monitor and Event Grid). Tags are dropped: ACS has none.
 */
export class EmailAcs extends EmailBase<EmailAcsNative, EmailAcsOptions> {
  private readonly _tokens = new WeakMap<EmailAcsNative, () => Promise<string>>();
  private _apiVersion = EMAIL_ACS_API_VERSION;
  private _isTrackingDisabled: boolean | undefined;

  /** The setup of an ACS Email connection; `main` without a name. */
  static create(name?: string): EmailAcsSetup {
    return new EmailAcsSetup(
      name,
      (settings, n, _library, hooks) => new EmailAcs(n, settings, hooks),
      EmailAcsConfig,
    );
  }

  protected constructor(
    name: string,
    settings: EmailSettings<EmailAcsOptions, EmailAcsOptions>,
    hooks: HookSet<EmailHook> | undefined,
  ) {
    super('acs', name, settings, undefined, hooks);
  }

  /**
   * The endpoint the driver calls, from the connection string or the options, for the transport
   * policy of `@leyyo/core` (common-1660): the access key signs every request and Entra ID sends a
   * token, so neither goes over plain HTTP off loopback without an exception. A connection string
   * that cannot be read is left to the open, which reports it.
   */
  protected override transportOf(options: EmailAcsOptions): readonly EmailTransport[] {
    if (options.connectionString !== undefined) {
      try {
        return [{ address: parseAzureConnectionString(options.connectionString).endpoint }];
      } catch {
        return [];
      }
    }
    return options.endpoint === undefined ? [] : [{ address: options.endpoint }];
  }

  /**
   * Creates the client with the access key's signature, or with the Entra ID token, taking the
   * first token within the connect limit (a wrong tenant, client or secret stops the start).
   * @throws {DeveloperError} `leyyo.email.acs.missing-credentials`, `leyyo.email.acs.invalid-tenant`,
   * `leyyo.email.acs.repeated-credential`,
   * `leyyo.http.signers.invalid-connection-string` of a broken connection string, and
   * `leyyo.cloud.azure.*` when the Entra ID options don't fit together.
   */
  protected async open(): Promise<EmailAcsNative> {
    const options = this.resolved();
    this._apiVersion = options.apiVersion ?? EMAIL_ACS_API_VERSION;
    this._isTrackingDisabled = options.userEngagementTrackingDisabled;
    const callMs = options.callTimeoutMs ?? EMAIL_CALL_TIMEOUT_MS;
    const common = {
      name: 'acs',
      // A third party: no correlation id, no baggage; only the key's signature or the token.
      shouldSendCorrelationId: false,
      shouldPropagate: false,
      // 0 leaves the time to the client's provider.
      ...(callMs === 0 ? {} : { timeoutMs: callMs }),
    };
    if (options.connectionString !== undefined) {
      if (azureCredentials.hasSource(options)) {
        throw new DeveloperError(
          'leyyo.email.acs.repeated-credential',
          'An ACS e-mail connection takes a connection string or Entra ID options, not both',
          {
            connection: this.name,
            driver: this.tech,
            hint: 'The client signs with the access key of the connection string or sends an Entra ID token; with both it would be unclear which one the calls use.',
            fix: 'Keep EMAIL_ACS_CONNECTION_STRING, or remove it and keep EMAIL_ACS_ENDPOINT with the Entra ID options.',
          },
        );
      }
      const { endpoint, accessKey } = parseAzureConnectionString(options.connectionString);
      return new HttpClient({
        ...common,
        ...this.insecureOption(),
        baseUrl: endpoint.replace(/\/+$/, ''),
        signer: azureHmacSigner({ accessKey }),
      });
    }
    const endpoint = this._entraEndpointOf(options).replace(/\/+$/, '');
    const token = this._tokenOf(options);
    await this._limited(token(), options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS);
    const client = new HttpClient({
      ...this.insecureOption(),
      ...common,
      baseUrl: endpoint,
      tokenProvider: this.preparedToken(token),
    });
    this._tokens.set(client, token);
    return client;
  }

  protected disconnect(): Promise<void> {
    // The client holds no connection of its own; its token goes with it.
    return Promise.resolve();
  }

  protected override async pingServer(native: EmailAcsNative, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    // With Entra ID, the kept token or a new one; ACS has no call every sender may make.
    await this._tokens.get(native)?.();
  }

  protected async deliver(
    native: EmailAcsNative,
    wire: WireEmail,
    signal: AbortSignal,
  ): Promise<EmailSent> {
    this.refuseTemplate(wire);
    this._check(wire);
    // The leading `/` keeps the `:` of the path from reading as a scheme.
    const response = await native.post<SendAnswer | undefined>('/emails:send', this._bodyOf(wire), {
      query: { 'api-version': this._apiVersion },
      signal,
      retry: false,
    });
    const id = this._idOf(response.body, response.headers);
    if (id === undefined) {
      throw new EmailProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    return { messageId: id, accepted: wire.recipients };
  }

  protected errorClassOf(e: unknown): EmailErrorClass | undefined {
    // Entra ID could not be reached by @azure/identity.
    const name = e instanceof Error ? e.name : '';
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
    // An error status: the code of ACS when its body has one, else the status.
    const code = this._codeOf(e.sensitive['body']);
    const known = code === undefined ? undefined : CODES[code];
    if (known !== undefined) {
      return known;
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    return e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
  }

  /**
   * What ACS cannot take, refused before the call: more than 50 recipients, more than 7.5 MB of
   * files.
   * @throws {EmailInvalidError} with the `field`.
   */
  private _check(wire: WireEmail): void {
    if (wire.recipients.length > EMAIL_ACS_MAX_RECIPIENTS) {
      throw new EmailInvalidError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        field: 'to',
      });
    }
    const bytes = wire.attachments.reduce((sum, a) => sum + a.content.byteLength, 0);
    if (bytes > EMAIL_ACS_MAX_ATTACHMENT_BYTES) {
      throw new EmailInvalidError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        field: 'attachments',
      });
    }
  }

  /**
   * The endpoint of the Entra ID mode, with its tenant checked when one is given.
   * @throws {DeveloperError} `leyyo.email.acs.missing-credentials`, `leyyo.email.acs.invalid-tenant`.
   */
  private _entraEndpointOf(options: EmailAcsOptions): string {
    const { endpoint, tenantId } = options;
    if (endpoint === undefined) {
      throw new DeveloperError(
        'leyyo.email.acs.missing-credentials',
        'An ACS e-mail connection needs a connection string, or an endpoint for Entra ID',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'ACS takes the access key of the resource (its connection string) or an Entra ID token of an identity with a role on the resource, sent to its endpoint.',
          fix: 'Give EMAIL_ACS_CONNECTION_STRING, or EMAIL_ACS_ENDPOINT with the Entra ID options (EMAIL_ACS_CLIENT_SECRET, _MANAGED_IDENTITY_CLIENT_ID, ...; DefaultAzureCredential without them).',
        },
      );
    }
    if (tenantId !== undefined && !TENANT.test(tenantId)) {
      throw new DeveloperError(
        'leyyo.email.acs.invalid-tenant',
        'The tenant of an ACS e-mail connection is its id or one of its domains',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The tenant is a part of the address of the token endpoint of Entra ID.',
          fix: 'Give the directory (tenant) id of the app registration: EMAIL_ACS_TENANT_ID=00000000-0000-0000-0000-000000000000.',
        },
      );
    }
    return endpoint;
  }

  /** The token provider of Entra ID: `@leyyo/cloud-azure` for the scope of ACS. */
  private _tokenOf(options: EmailAcsOptions): () => Promise<string> {
    return azureCredentials.bearerOf(azureCredentials.credentialOf(options), EMAIL_ACS_SCOPE);
  }

  /**
   * Runs the first token request within `limitMs` (`0` for no limit).
   * @throws {EmailTimeoutError} when it takes longer.
   */
  private async _limited(running: Promise<unknown>, limitMs: number): Promise<void> {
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

  /** `error.code` of the body of an error answer; `undefined` when it has none. */
  private _codeOf(body: unknown): string | undefined {
    if (typeof body !== 'object' || body === null || !('error' in body)) {
      return undefined;
    }
    const { error } = body;
    return typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      typeof error.code === 'string'
      ? error.code
      : undefined;
  }

  /** The id of the send's operation: `id` of the body, else the last part of `Operation-Location`. */
  private _idOf(
    body: SendAnswer | undefined,
    headers: Readonly<Record<string, string>>,
  ): string | undefined {
    if (typeof body?.id === 'string' && body.id !== '') {
      return body.id;
    }
    const location = headers['operation-location'];
    const id = location === undefined ? undefined : /\/operations\/([^/?]+)/.exec(location)?.[1];
    return id === undefined || id === '' ? undefined : id;
  }

  /** The `EmailMessage` of ACS of a message. */
  private _bodyOf(wire: WireContentEmail): Record<string, unknown> {
    const list = (addresses: readonly WireAddress[]): AcsAddress[] =>
      addresses.map((a) => this._addressOf(a));
    return {
      senderAddress: wire.from.address,
      content: {
        subject: wire.subject,
        ...(wire.text === undefined ? {} : { plainText: wire.text }),
        ...(wire.html === undefined ? {} : { html: wire.html }),
      },
      recipients: {
        to: list(wire.to),
        ...(wire.cc.length === 0 ? {} : { cc: list(wire.cc) }),
        ...(wire.bcc.length === 0 ? {} : { bcc: list(wire.bcc) }),
      },
      ...(wire.replyTo === undefined ? {} : { replyTo: [this._addressOf(wire.replyTo)] }),
      ...(wire.attachments.length === 0
        ? {}
        : {
            attachments: wire.attachments.map((a) => ({
              name: a.filename,
              contentType: a.contentType ?? OCTET_STREAM,
              contentInBase64: Buffer.from(a.content).toString('base64'),
              ...(a.contentId === undefined ? {} : { contentId: a.contentId }),
            })),
          }),
      ...(Object.keys(wire.headers).length === 0 ? {} : { headers: { ...wire.headers } }),
      ...(this._isTrackingDisabled === undefined
        ? {}
        : { userEngagementTrackingDisabled: this._isTrackingDisabled }),
    };
  }

  /** A mailbox as ACS takes it. */
  private _addressOf(address: WireAddress): AcsAddress {
    return {
      address: address.address,
      ...(address.name === undefined ? {} : { displayName: address.name }),
    };
  }
}
