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
  type WireEmail,
  type EmailTransport,
} from '@leyyo/email';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import { tencentCloudSigner } from '@leyyo/http-signers';
import {
  EMAIL_TENCENT_ENDPOINT,
  EmailTencentConfig,
  type EmailTencentOptions,
} from './config/tencent.config.ts';

/** The native client: an `HttpClient` of `@leyyo/http` that signs with TC3-HMAC-SHA256. */
export type EmailTencentNative = HttpClient;

/** The API version of Tencent Cloud SES's `SendEmail`. */
const VERSION = '2020-10-02';

/** The setup of `EmailTencent`: `.configure(...)`, `.attach()`. */
export class EmailTencentSetup extends EmailSetup<EmailTencent, EmailTencentOptions> {}

/** The answer of Tencent Cloud API 3.0: `Response` with the result or `Error`. */
interface TencentAnswer {
  readonly Response?: {
    readonly MessageId?: unknown;
    readonly Error?: { readonly Code?: unknown };
  };
}

/** The most addresses of `Destination`. */
const MAX_TO = 50;

/** The most addresses of `Cc` and of `Bcc`. */
const MAX_COPIES = 20;

/** The most files of one message. */
const MAX_ATTACHMENTS = 10;

/**
 * The most bytes of the files of one message, all together: 4 MB (the request is at most 8 MB,
 * and base64 makes them larger).
 */
export const EMAIL_TENCENT_MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;

/** The longest file name. */
const MAX_FILE_NAME = 255;

/** The most bytes of the JSON of `TemplateData` Tencent takes. */
const MAX_TEMPLATE_DATA_BYTES = 800;

/** Tencent's error codes (`Error.Code`), exactly; they say more than their family. */
const CODES: Readonly<Record<string, EmailErrorClass>> = {
  // The setup: the sender, the account, the rights of the account.
  'FailedOperation.NotAuthenticatedSender': EmailAuthenticationError,
  'FailedOperation.IncorrectSender': EmailAuthenticationError,
  'FailedOperation.WithOutPermission': EmailAuthenticationError,
  'FailedOperation.NoAttachPermission': EmailAuthenticationError,
  'InvalidParameterValue.InvalidEmailIdentity': EmailAuthenticationError,
  // A limit of the account or of a recipient's provider.
  'FailedOperation.ExceedSendLimit': EmailQuotaError,
  'FailedOperation.FrequencyLimit': EmailQuotaError,
  'FailedOperation.HighRejectionRate': EmailQuotaError,
  'FailedOperation.TemporaryBlocked': EmailQuotaError,
  'FailedOperation.InsufficientBalance': EmailQuotaError,
  'FailedOperation.InsufficientQuota': EmailQuotaError,
  'FailedOperation.SendEmailErr': EmailProviderError,
  ResourceUnavailable: EmailUnavailableError,
};

/** Tencent's error families (the code before the first `.`), after the exact codes. */
const FAMILIES: Readonly<Record<string, EmailErrorClass>> = {
  AuthFailure: EmailAuthenticationError,
  UnauthorizedOperation: EmailAuthenticationError,
  OperationDenied: EmailAuthenticationError,
  RequestLimitExceeded: EmailQuotaError,
  LimitExceeded: EmailQuotaError,
  FailedOperation: EmailRejectedError,
  InvalidParameter: EmailRejectedError,
  InvalidParameterValue: EmailRejectedError,
  MissingParameter: EmailRejectedError,
  UnknownParameter: EmailRejectedError,
  UnsupportedOperation: EmailRejectedError,
  ResourceUnavailable: EmailUnavailableError,
  ResourceInsufficient: EmailUnavailableError,
  InternalError: EmailProviderError,
};

/**
 * Tencent Cloud SES over `SendEmail` of its API 3.0, through `HttpClient` of `@leyyo/http`,
 * without the SDK: every request is signed with TC3-HMAC-SHA256 by `tencentCloudSigner` of
 * `@leyyo/http-signers` (the client's `signer`). `EmailTencent.configure(EMAIL_TENCENT_CONFIG)`
 * reads `EMAIL_TENCENT_*`, `.configure({ secretId, secretKey, region, from })` takes the options.
 * The application attaches an http-client provider (`@leyyo/http-fetch`).
 *
 * The message goes as `Simple` content (base64 HTML and text), which Tencent opens only to the
 * accounts it configured for it; the others send templates only and get
 * `FailedOperation.WithOutPermission` (`EmailAuthenticationError`). Tencent has no tags (dropped),
 * no names of recipients (sent as addresses) and no inline files (sent as attachments). Opening
 * makes no call.
 */
export class EmailTencent extends EmailBase<EmailTencentNative, EmailTencentOptions> {
  /** The setup of a Tencent Cloud SES connection; `main` without a name. */
  static create(name?: string): EmailTencentSetup {
    return new EmailTencentSetup(
      name,
      (settings, n, _library, hooks) => new EmailTencent(n, settings, hooks),
      EmailTencentConfig,
    );
  }

  protected constructor(
    name: string,
    settings: EmailSettings<EmailTencentOptions, EmailTencentOptions>,
    hooks: HookSet<EmailHook> | undefined,
  ) {
    super('tencent', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: EmailTencentOptions): readonly EmailTransport[] {
    return options.endpoint === undefined ? [] : [{ address: options.endpoint }];
  }

  /** Creates the client; makes no call (a key allowed only to send may read nothing else). */
  protected open(): Promise<EmailTencentNative> {
    const { secretId, secretKey, region, endpoint, callTimeoutMs } = this.resolved();
    const timeoutMs = callTimeoutMs ?? EMAIL_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'tencent',
        baseUrl: endpoint ?? EMAIL_TENCENT_ENDPOINT,
        // A third party: no correlation id, no baggage; only the signature of the key.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        signer: tencentCloudSigner({
          secretId,
          secretKey,
          service: 'ses',
          action: 'SendEmail',
          version: VERSION,
          region,
        }),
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
    native: EmailTencentNative,
    wire: WireEmail,
    signal: AbortSignal,
  ): Promise<EmailSent> {
    this._check(wire);
    const { body } = await native.post<TencentAnswer | undefined>('', this._requestOf(wire), {
      signal,
      retry: false,
    });
    // Tencent answers its errors with 200 and Response.Error.
    const code = this._codeOf(body);
    if (code !== undefined) {
      const cls = this._classOfCode(code);
      throw new cls({ connection: this.name, driver: this.tech, op: 'send', errorCode: code });
    }
    const id = body?.Response?.MessageId;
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
    // An error status: Tencent's code when its body has one, else the status.
    const code = this._codeOf(e.sensitive['body']);
    if (code !== undefined) {
      return this._classOfCode(code);
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    return e instanceof BaseError ? this._codeOf(e.sensitive['body']) : undefined;
  }

  /** `Response.Error.Code` of an answer; `undefined` when it has none. */
  private _codeOf(answer: unknown): string | undefined {
    if (typeof answer !== 'object' || answer === null || !('Response' in answer)) {
      return undefined;
    }
    const { Response: response } = answer;
    if (typeof response !== 'object' || response === null || !('Error' in response)) {
      return undefined;
    }
    const { Error: error } = response;
    return typeof error === 'object' &&
      error !== null &&
      'Code' in error &&
      typeof error.Code === 'string' &&
      error.Code !== ''
      ? error.Code
      : undefined;
  }

  /** The class of an error code: Tencent's codes, then their families. */
  private _classOfCode(code: string): EmailErrorClass {
    return CODES[code] ?? FAMILIES[code.split('.')[0] ?? ''] ?? EmailProviderError;
  }

  /**
   * What `SendEmail` cannot take, refused before the call.
   * @throws {EmailInvalidError} with the `field`.
   */
  private _check(wire: WireEmail): void {
    const refuse = (field: string): never => {
      throw new EmailInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.to.length > MAX_TO) {
      refuse('to');
    }
    if (wire.cc.length > MAX_COPIES) {
      refuse('cc');
    }
    if (wire.bcc.length > MAX_COPIES) {
      refuse('bcc');
    }
    if (wire.template !== undefined) {
      // SendEmail needs a subject next to a template too; its data is 800 bytes of JSON at most.
      if (wire.subject === undefined) {
        refuse('subject');
      }
      this.numericTemplateId(wire.template);
      if (Buffer.byteLength(JSON.stringify(wire.template.data)) > MAX_TEMPLATE_DATA_BYTES) {
        refuse('template');
      }
    }
    // The alias of the sender is written `alias <address>`; a colon would end it.
    if (wire.from.name?.includes(':') === true) {
      refuse('from');
    }
    const bytes = wire.attachments.reduce((sum, a) => sum + a.content.byteLength, 0);
    if (
      wire.attachments.length > MAX_ATTACHMENTS ||
      bytes > EMAIL_TENCENT_MAX_ATTACHMENT_BYTES ||
      wire.attachments.some((a) => a.filename.length > MAX_FILE_NAME)
    ) {
      refuse('attachments');
    }
  }

  /**
   * The request of `SendEmail` of a message: simple content, base64, or a template of the account
   * (its numeric id, its data as JSON) with the message's subject.
   */
  private _requestOf(wire: WireEmail): Record<string, unknown> {
    const { triggerType, unsubscribe } = this.resolved();
    const base64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64');
    const to = new Set(wire.to.map((a) => a.address));
    // Tencent refuses an address in both Destination and Bcc.
    const bcc = wire.bcc.map((a) => a.address).filter((a) => !to.has(a));
    const from =
      wire.from.name === undefined ? wire.from.address : `${wire.from.name} <${wire.from.address}>`;
    const headers = Object.keys(wire.headers).length === 0 ? undefined : wire.headers;
    return {
      FromEmailAddress: from,
      Subject: wire.subject,
      ...(to.size === 0 ? {} : { Destination: [...to] }),
      ...(wire.cc.length === 0 ? {} : { Cc: wire.cc.map((a) => a.address) }),
      ...(bcc.length === 0 ? {} : { Bcc: bcc }),
      ...(wire.replyTo === undefined ? {} : { ReplyToAddresses: wire.replyTo.address }),
      ...(wire.template === undefined
        ? {
            Simple: {
              ...(wire.html === undefined ? {} : { Html: base64(wire.html) }),
              ...(wire.text === undefined ? {} : { Text: base64(wire.text) }),
            },
          }
        : {
            Template: {
              TemplateID: this.numericTemplateId(wire.template),
              TemplateData: JSON.stringify(wire.template.data),
            },
          }),
      ...(wire.attachments.length === 0
        ? {}
        : {
            Attachments: wire.attachments.map((a) => ({
              FileName: a.filename,
              Content: Buffer.from(a.content).toString('base64'),
            })),
          }),
      ...(headers === undefined ? {} : { SmtpHeaders: JSON.stringify(headers) }),
      ...(triggerType === undefined ? {} : { TriggerType: triggerType }),
      ...(unsubscribe === undefined ? {} : { Unsubscribe: unsubscribe }),
    };
  }
}
