import { DeveloperError, type HookSet } from '@leyyo/core';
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
} from '@leyyo/email';
import { OidcAnswerError, oidcClientCredentials, OidcTokenRefusedError } from '@leyyo/http';
import {
  createCommunicationAccessKeyCredentialPolicy,
  parseConnectionString,
} from '@azure/communication-common';
import {
  createDefaultHttpClient,
  createEmptyPipeline,
  createHttpHeaders,
  createPipelineRequest,
  type HttpClient,
  type Pipeline,
  type PipelinePolicy,
  type PipelineResponse,
} from '@azure/core-rest-pipeline';
import {
  EMAIL_ACS_API_VERSION,
  EMAIL_ACS_LOGIN_URL,
  EMAIL_ACS_MAX_ATTACHMENT_BYTES,
  EMAIL_ACS_MAX_RECIPIENTS,
  EMAIL_ACS_SCOPE,
  EmailAcsConfig,
  type EmailAcsOptions,
} from './config/acs.config.ts';

/**
 * The native client: the HTTP pipeline of the Azure SDK with the driver's one policy (the access
 * key's signature, or the Entra ID token), its HTTP client and the endpoint of the resource.
 */
export interface EmailAcsNative {
  /** The pipeline: no retries, no logs; only the authentication of the resource. */
  readonly pipeline: Pipeline;
  /** The HTTP client the pipeline sends through. */
  readonly client: HttpClient;
  /** The endpoint of the resource, without a trailing `/`. */
  readonly endpoint: string;
}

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
 * Azure Communication Services Email over `POST {endpoint}/emails:send` of its REST API, sent
 * through the HTTP pipeline of the Azure SDK (`@azure/core-rest-pipeline`): the access key signs
 * every request with HMAC-SHA256 in the `Authorization` header (the policy of
 * `@azure/communication-common`), which `HttpClient` of `@leyyo/http` does not let a caller write
 * (`docs/design.md`); with Entra ID, the token of `oidcClientCredentials` of `@leyyo/http` goes in
 * the same header. `EmailAcs.configure(EMAIL_ACS_CONFIG)` reads `EMAIL_ACS_*`,
 * `.configure({ connectionString, from })` or `.configure({ endpoint, tenantId, clientId,
 * clientSecret, from })` takes the options.
 *
 * ACS answers `202` with the id of the send's operation; the driver returns it and never polls the
 * operation (the status is in Azure Monitor and Event Grid). Tags are dropped: ACS has none.
 */
export class EmailAcs extends EmailBase<EmailAcsNative, EmailAcsOptions> {
  private _token: (() => Promise<string>) | undefined;
  private _apiVersion = EMAIL_ACS_API_VERSION;
  private _isTrackingDisabled: boolean | undefined;
  private _callMs = EMAIL_CALL_TIMEOUT_MS;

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
   * Creates the pipeline with the access key's signature, or with the Entra ID token, taking the
   * first token within the connect limit (a wrong tenant, client or secret stops the start).
   * @throws {DeveloperError} `leyyo.email.acs.missing-credentials`, `leyyo.email.acs.invalid-tenant`.
   */
  protected async open(): Promise<EmailAcsNative> {
    const options = this.resolved();
    this._apiVersion = options.apiVersion ?? EMAIL_ACS_API_VERSION;
    this._isTrackingDisabled = options.userEngagementTrackingDisabled;
    this._callMs = options.callTimeoutMs ?? EMAIL_CALL_TIMEOUT_MS;
    const pipeline = createEmptyPipeline();
    let endpoint: string;
    if (options.connectionString !== undefined) {
      const parsed = parseConnectionString(options.connectionString);
      endpoint = parsed.endpoint;
      pipeline.addPolicy(createCommunicationAccessKeyCredentialPolicy(parsed.credential));
    } else {
      endpoint = this._entraEndpointOf(options);
      const token = this._tokenOf(options);
      pipeline.addPolicy(this._bearerPolicy(token));
      await this._limited(token(), options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS);
      this._token = token;
    }
    return { pipeline, client: createDefaultHttpClient(), endpoint: endpoint.replace(/\/+$/, '') };
  }

  protected disconnect(): Promise<void> {
    // The HTTP client of the Azure SDK keeps its agents per process; the next open takes a new token.
    this._token = undefined;
    return Promise.resolve();
  }

  protected override async pingServer(_native: EmailAcsNative, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    // With Entra ID, the kept token or a new one; ACS has no call every sender may make.
    await this._token?.();
  }

  protected async deliver(
    native: EmailAcsNative,
    wire: WireEmail,
    signal: AbortSignal,
  ): Promise<EmailSent> {
    this.refuseTemplate(wire);
    this._check(wire);
    const request = createPipelineRequest({
      url: `${native.endpoint}/emails:send?api-version=${encodeURIComponent(this._apiVersion)}`,
      method: 'POST',
      headers: createHttpHeaders({
        'Content-Type': 'application/json',
        Accept: 'application/json',
      }),
      body: JSON.stringify(this._bodyOf(wire)),
      abortSignal: signal,
      // 0: no limit of the HTTP client; the call's own limit is the base's.
      timeout: this._callMs,
      // Plain HTTP only to this machine (a test server); the credentials never cross a network so.
      allowInsecureConnection: this._isLoopback(native.endpoint),
    });
    const response = await native.pipeline.sendRequest(native.client, request);
    if (response.status >= 300) {
      throw this._errorOf(response);
    }
    const id = this._idOf(response);
    if (id === undefined) {
      throw new EmailProviderError({ connection: this.name, op: 'send' });
    }
    return { messageId: id, accepted: wire.recipients };
  }

  protected errorClassOf(e: unknown): EmailErrorClass | undefined {
    // Entra ID refused the client (a wrong secret, an unknown tenant or client: AADSTS...).
    if (e instanceof OidcTokenRefusedError) {
      return EmailAuthenticationError;
    }
    if (e instanceof OidcAnswerError) {
      return EmailProviderError;
    }
    if (typeof e !== 'object' || e === null) {
      return undefined;
    }
    // The signal of the send, or the limit of the HTTP client.
    if ('name' in e && (e.name === 'AbortError' || e.name === 'TimeoutError')) {
      return EmailTimeoutError;
    }
    if ('code' in e && (this.isNetworkCode(e.code) || e.code === 'REQUEST_SEND_ERROR')) {
      return EmailUnavailableError;
    }
    return undefined;
  }

  /**
   * What ACS cannot take, refused before the call: more than 50 recipients, more than 7.5 MB of
   * files.
   * @throws {EmailInvalidError} with the `field`.
   */
  private _check(wire: WireEmail): void {
    if (wire.recipients.length > EMAIL_ACS_MAX_RECIPIENTS) {
      throw new EmailInvalidError({ connection: this.name, op: 'send', field: 'to' });
    }
    const bytes = wire.attachments.reduce((sum, a) => sum + a.content.byteLength, 0);
    if (bytes > EMAIL_ACS_MAX_ATTACHMENT_BYTES) {
      throw new EmailInvalidError({ connection: this.name, op: 'send', field: 'attachments' });
    }
  }

  /**
   * The endpoint of the Entra ID mode, with its application checked.
   * @throws {DeveloperError} `leyyo.email.acs.missing-credentials`, `leyyo.email.acs.invalid-tenant`.
   */
  private _entraEndpointOf(options: EmailAcsOptions): string {
    const { endpoint, tenantId, clientId, clientSecret } = options;
    if (
      endpoint === undefined ||
      tenantId === undefined ||
      clientId === undefined ||
      clientSecret === undefined
    ) {
      throw new DeveloperError(
        'leyyo.email.acs.missing-credentials',
        'An ACS e-mail connection needs a connection string, or an endpoint with an Entra ID application',
        {
          connection: this.name,
          hint: 'ACS takes the access key of the resource (its connection string) or an Entra ID token of an application with a role on the resource.',
          fix: 'Give EMAIL_ACS_CONNECTION_STRING, or EMAIL_ACS_ENDPOINT with EMAIL_ACS_TENANT_ID, EMAIL_ACS_CLIENT_ID and EMAIL_ACS_CLIENT_SECRET.',
        },
      );
    }
    if (!TENANT.test(tenantId)) {
      throw new DeveloperError(
        'leyyo.email.acs.invalid-tenant',
        'The tenant of an ACS e-mail connection is its id or one of its domains',
        {
          connection: this.name,
          hint: 'The tenant is a part of the address of the token endpoint ({loginUrl}{tenantId}/oauth2/v2.0/token).',
          fix: 'Give the directory (tenant) id of the app registration: EMAIL_ACS_TENANT_ID=00000000-0000-0000-0000-000000000000.',
        },
      );
    }
    return endpoint;
  }

  /** The token provider of the Entra ID application: the client-credentials grant. */
  private _tokenOf(options: EmailAcsOptions): () => Promise<string> {
    const loginUrl = (options.loginUrl ?? EMAIL_ACS_LOGIN_URL).replace(/\/+$/, '');
    const provider = oidcClientCredentials({
      tokenUrl: `${loginUrl}/${options.tenantId ?? ''}/oauth2/v2.0/token`,
      clientId: options.clientId ?? '',
      clientSecret: options.clientSecret ?? '',
      scope: EMAIL_ACS_SCOPE,
    });
    return async () => {
      const token = await provider();
      if (token === undefined || token === '') {
        throw new EmailProviderError({ connection: this.name, op: 'token' });
      }
      return token;
    };
  }

  /** The policy that writes the Entra ID token as `Authorization: Bearer ...`. */
  private _bearerPolicy(token: () => Promise<string>): PipelinePolicy {
    return {
      name: 'leyyoEmailAcsBearer',
      sendRequest: async (request, next) => {
        request.headers.set('Authorization', `Bearer ${await token()}`);
        return next(request);
      },
    };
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
        reject(new EmailTimeoutError({ connection: this.name, op: 'connect' }));
      }, limitMs);
    });
    try {
      await Promise.race([running, expired]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** The error of an answer with an error status: by ACS's code, then by the status. */
  private _errorOf(response: PipelineResponse): Error {
    const code = this._codeOf(response);
    const cls = CODES[code ?? ''] ?? this.classOfStatus(response.status);
    return new cls({
      connection: this.name,
      op: 'send',
      status: response.status,
      ...(code === undefined ? {} : { errorCode: code }),
    });
  }

  /** The error code of an answer: `error.code` of its body, else `x-ms-error-code`. */
  private _codeOf(response: PipelineResponse): string | undefined {
    const body = this._jsonOf(response);
    if (typeof body === 'object' && body !== null && 'error' in body) {
      const { error } = body;
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        typeof error.code === 'string'
      ) {
        return error.code;
      }
    }
    return response.headers.get('x-ms-error-code');
  }

  /** The id of the send's operation: `id` of the body, else the last part of `Operation-Location`. */
  private _idOf(response: PipelineResponse): string | undefined {
    const body = this._jsonOf(response);
    if (
      typeof body === 'object' &&
      body !== null &&
      'id' in body &&
      typeof body.id === 'string' &&
      body.id !== ''
    ) {
      return body.id;
    }
    const location = response.headers.get('operation-location');
    const id = location === undefined ? undefined : /\/operations\/([^/?]+)/.exec(location)?.[1];
    return id === undefined || id === '' ? undefined : id;
  }

  /** The body of an answer as JSON; `undefined` when it is none. */
  private _jsonOf(response: PipelineResponse): unknown {
    try {
      return response.bodyAsText === undefined || response.bodyAsText === null
        ? undefined
        : (JSON.parse(response.bodyAsText) as unknown);
    } catch {
      return undefined;
    }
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

  /** Whether an `http:` endpoint is this machine. */
  private _isLoopback(endpoint: string): boolean {
    const { protocol, hostname } = new URL(endpoint);
    return protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(hostname);
  }

  /** A mailbox as ACS takes it. */
  private _addressOf(address: WireAddress): AcsAddress {
    return {
      address: address.address,
      ...(address.name === undefined ? {} : { displayName: address.name }),
    };
  }
}
