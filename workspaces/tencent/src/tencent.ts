import type { HookSet } from '@leyyo/core';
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
} from '@leyyo/email';
import tencentcloud from 'tencentcloud-sdk-nodejs-ses';
import {
  EMAIL_TENCENT_ENDPOINT,
  EmailTencentConfig,
  type EmailTencentOptions,
} from './config/tencent.config.ts';

/** The client of the Tencent Cloud SDK for SES (API version 2020-10-02). */
const SesClient = tencentcloud.ses.v20201002.Client;

/** The native client: the Tencent Cloud SDK's client of SES. */
export type EmailTencentNative = InstanceType<typeof SesClient>;

/** The setup of `EmailTencent`: `.configure(...)`, `.attach()`. */
export class EmailTencentSetup extends EmailSetup<EmailTencent, EmailTencentOptions> {}

/** The answer of `SendEmail`. */
interface SendEmailAnswer {
  readonly MessageId?: unknown;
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
 * Tencent Cloud SES over `SendEmail` of its API 3.0, through the Tencent Cloud SDK
 * (`tencentcloud-sdk-nodejs-ses`): the API is signed with TC3-HMAC-SHA256 in the `Authorization`
 * header, which `HttpClient` of `@leyyo/http` does not let a caller write (`docs/design.md`).
 * `EmailTencent.configure(EMAIL_TENCENT_CONFIG)` reads `EMAIL_TENCENT_*`,
 * `.configure({ secretId, secretKey, region, from })` takes the options.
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

  /** Creates the SDK's client; makes no call (a key allowed only to send may read nothing else). */
  protected open(): Promise<EmailTencentNative> {
    const { secretId, secretKey, region, endpoint, callTimeoutMs } = this.resolved();
    const url = new URL(endpoint ?? EMAIL_TENCENT_ENDPOINT);
    const limitMs = callTimeoutMs ?? EMAIL_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new SesClient({
        credential: { secretId, secretKey },
        region,
        profile: {
          httpProfile: {
            protocol: `${url.protocol}//`,
            endpoint: url.host,
            // Seconds; 0 leaves the SDK's own limit (60 s).
            ...(limitMs === 0 ? {} : { reqTimeout: limitMs / 1000 }),
          },
        },
      }),
    );
  }

  protected disconnect(): Promise<void> {
    // The SDK's client holds no connection of its own.
    return Promise.resolve();
  }

  protected async deliver(
    native: EmailTencentNative,
    wire: WireEmail,
    signal: AbortSignal,
  ): Promise<EmailSent> {
    this._check(wire);
    let answer: SendEmailAnswer;
    try {
      answer = (await native.request('SendEmail', this._requestOf(wire), {
        signal,
      })) as SendEmailAnswer;
    } catch (e) {
      // The SDK hides why a request it gave up on failed; the signal says it.
      if (signal.aborted) {
        throw EmailTimeoutError.from(e, { connection: this.name, op: 'send' });
      }
      throw e;
    }
    const id = answer.MessageId;
    if (typeof id !== 'string' || id === '') {
      throw new EmailProviderError({ connection: this.name, op: 'send' });
    }
    return { messageId: id, accepted: wire.recipients };
  }

  protected errorClassOf(e: unknown): EmailErrorClass | undefined {
    if (typeof e !== 'object' || e === null) {
      return undefined;
    }
    if ('code' in e && typeof e.code === 'string' && e.code !== '') {
      return this._classOfCode(e.code);
    }
    if ('httpCode' in e && typeof e.httpCode === 'number') {
      return this.classOfStatus(e.httpCode);
    }
    // No answer: the SDK keeps only the message of the error of its HTTP library.
    if ('requestId' in e) {
      const message = 'message' in e && typeof e.message === 'string' ? e.message : '';
      return /timeout|timed out|abort/i.test(message) ? EmailTimeoutError : EmailUnavailableError;
    }
    return undefined;
  }

  /** The class of an error code: Node's socket codes, Tencent's codes, then their families. */
  private _classOfCode(code: string): EmailErrorClass {
    if (this.isNetworkCode(code)) {
      return EmailUnavailableError;
    }
    return CODES[code] ?? FAMILIES[code.split('.')[0] ?? ''] ?? EmailProviderError;
  }

  /**
   * What `SendEmail` cannot take, refused before the call.
   * @throws {EmailInvalidError} with the `field`.
   */
  private _check(wire: WireEmail): void {
    const refuse = (field: string): never => {
      throw new EmailInvalidError({ connection: this.name, op: 'send', field });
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
