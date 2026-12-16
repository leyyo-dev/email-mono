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
  type WireTemplate,
  type EmailTransport,
} from '@leyyo/email';
import {
  HttpClient,
  HttpClientCanceledError,
  HttpClientNetworkError,
  HttpClientTimeoutError,
} from '@leyyo/http';
import { alibabaCloudSigner } from '@leyyo/http-signers';
import {
  EMAIL_ALIBABA_BASE_URL,
  EmailAlibabaConfig,
  type EmailAlibabaOptions,
} from './config/alibaba.config.ts';
import { formEncoder } from './form-encoder.ts';

/** The setup of `EmailAlibaba`: `.configure(...)`, `.attach()`. */
export class EmailAlibabaSetup extends EmailSetup<EmailAlibaba, EmailAlibabaOptions> {}

/** The answer of `SingleSendMail`, and the body of DirectMail's errors. */
interface DirectMailAnswer {
  readonly EnvId?: unknown;
  readonly RequestId?: unknown;
  readonly Code?: unknown;
}

/** The API version of DirectMail's `SingleSendMail`. */
const VERSION = '2015-11-23';

/** The most addresses of `ToAddress`. */
const MAX_TO = 100;

/** The most addresses of `BccAddress`. */
const MAX_BCC = 2;

/** The most headers of `Headers`. */
const MAX_HEADERS = 10;

/** The longest `FromAlias`. */
const MAX_ALIAS = 15;

/** The longest `Subject`. */
const MAX_SUBJECT = 256;

/** A tag DirectMail takes as `TagName`: letters, digits, `_` and `-`, at most 128. */
const TAG = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * The headers DirectMail takes: `List-Unsubscribe`, `List-Unsubscribe-Post` and custom
 * `X-User-...` ones (`X-User-Notify-...` are passed on to its events).
 */
const HEADER = /^(list-unsubscribe|list-unsubscribe-post|x-user-.+)$/i;

/** DirectMail's error codes (`Code`), by their start: they say more than the status. */
const CODES: readonly (readonly [string, EmailErrorClass])[] = [
  ['InvalidAccessKeyId', EmailAuthenticationError],
  ['SignatureDoesNotMatch', EmailAuthenticationError],
  ['IncompleteSignature', EmailAuthenticationError],
  ['InvalidSecurityToken', EmailAuthenticationError],
  ['Forbidden', EmailAuthenticationError],
  ['NoPermission', EmailAuthenticationError],
  // The sender address is not configured in DirectMail (in this region).
  ['InvalidMailAddress.NotFound', EmailAuthenticationError],
  ['InvalidAccountName', EmailAuthenticationError],
  ['Throttling', EmailQuotaError],
  ['QuotaExceeded', EmailQuotaError],
  ['ServiceUnavailable', EmailUnavailableError],
  ['InternalError', EmailProviderError],
];

/**
 * Alibaba Cloud DirectMail over `SingleSendMail` of its RPC API, through `HttpClient` of
 * `@leyyo/http`, without the SDK: the parameters in a form body, every request signed with
 * signature V3 (ACS3-HMAC-SHA256) in the `Authorization` header by `alibabaCloudSigner` of
 * `@leyyo/http-signers` (the client's `signer`); the RPC signature V2 (HMAC-SHA1 in the
 * parameters) is discontinued. `EmailAlibaba.configure(EMAIL_ALIBABA_CONFIG)` reads `EMAIL_ALIBABA_*`,
 * `.configure({ accessKeyId, accessKeySecret, from })` takes the options. The application attaches
 * an http-client provider (`@leyyo/http-fetch`).
 *
 * The API takes no copies and no files: a message with `cc` or attachments, more than two `bcc`
 * or more than 100 `to` is refused before the call (`EmailInvalidError`). Opening makes no call.
 */
export class EmailAlibaba extends EmailBase<HttpClient, EmailAlibabaOptions> {
  /** The setup of a DirectMail connection; `main` without a name. */
  static create(name?: string): EmailAlibabaSetup {
    return new EmailAlibabaSetup(
      name,
      (settings, n, _library, hooks) => new EmailAlibaba(n, settings, hooks),
      EmailAlibabaConfig,
    );
  }

  protected constructor(
    name: string,
    settings: EmailSettings<EmailAlibabaOptions, EmailAlibabaOptions>,
    hooks: HookSet<EmailHook> | undefined,
  ) {
    super('alibaba', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: EmailAlibabaOptions): readonly EmailTransport[] {
    return options.baseUrl === undefined ? [] : [{ address: options.baseUrl }];
  }

  /** Creates the client; makes no call (a key allowed only to send may read nothing else). */
  protected open(): Promise<HttpClient> {
    const { baseUrl, callTimeoutMs, accessKeyId, accessKeySecret } = this.resolved();
    const timeoutMs = callTimeoutMs ?? EMAIL_CALL_TIMEOUT_MS;
    return Promise.resolve(
      new HttpClient({
        ...this.insecureOption(),
        name: 'alibaba',
        baseUrl: baseUrl ?? EMAIL_ALIBABA_BASE_URL,
        // A third party: no correlation id, no baggage; only the signature of the key.
        shouldSendCorrelationId: false,
        shouldPropagate: false,
        signer: alibabaCloudSigner({
          accessKeyId,
          accessKeySecret,
          action: 'SingleSendMail',
          version: VERSION,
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
    native: HttpClient,
    wire: WireEmail,
    signal: AbortSignal,
  ): Promise<EmailSent> {
    this._check(wire);
    if (wire.template !== undefined) {
      // A value DirectMail cannot take as a string is refused before the call.
      this._templateOf(wire.template);
    }
    const { body } = await native.post<DirectMailAnswer | undefined>(
      '',
      formEncoder.encode(this._paramsOf(wire)),
      {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal,
        retry: false,
      },
    );
    // EnvId names the sending in DirectMail's records; RequestId only the call.
    const id = typeof body?.EnvId === 'string' && body.EnvId !== '' ? body.EnvId : body?.RequestId;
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
    const code =
      typeof answer === 'object' && answer !== null && 'Code' in answer ? answer.Code : undefined;
    if (typeof code === 'string') {
      const known = CODES.find(([start]) => code.startsWith(start));
      if (known !== undefined) {
        return known[1];
      }
    }
    const status = e.params['status'];
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    const answer = e instanceof BaseError ? e.sensitive['body'] : undefined;
    const code =
      typeof answer === 'object' && answer !== null && 'Code' in answer ? answer.Code : undefined;
    return typeof code === 'string' ? code : undefined;
  }

  /**
   * What `SingleSendMail` cannot take, refused before the call.
   * @throws {EmailInvalidError} with the `field`.
   */
  private _check(wire: WireEmail): void {
    const refuse = (field: string): never => {
      throw new EmailInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    const [tag] = wire.tags;
    if (wire.to.length === 0 || wire.to.length > MAX_TO) {
      refuse('to');
    }
    if (wire.cc.length > 0) {
      refuse('cc');
    }
    if (wire.bcc.length > MAX_BCC) {
      refuse('bcc');
    }
    if (wire.attachments.length > 0) {
      refuse('attachments');
    }
    const headers = Object.keys(wire.headers);
    if (headers.length > MAX_HEADERS || headers.some((h) => !HEADER.test(h))) {
      refuse('headers');
    }
    if ((wire.from.name?.length ?? 0) > MAX_ALIAS) {
      refuse('from');
    }
    if ((wire.subject ?? '').length > MAX_SUBJECT) {
      refuse('subject');
    }
    if (tag !== undefined && !TAG.test(tag)) {
      refuse('tags');
    }
  }

  /**
   * The `Template` parameter of `SingleSendMail` (sent as JSON): the template's id and its data,
   * every value a string, as DirectMail takes them.
   * @throws {EmailInvalidError} for a value that is no string, number or boolean.
   */
  private _templateOf(template: WireTemplate): {
    TemplateId: string;
    TemplateData: Record<string, string>;
  } {
    const data: Record<string, string> = {};
    for (const [key, value] of Object.entries(template.data)) {
      if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
        throw new EmailInvalidError({
          connection: this.name,
          driver: this.tech,
          op: 'send',
          field: 'template',
        });
      }
      data[key] = String(value);
    }
    return { TemplateId: template.id, TemplateData: data };
  }

  /** The parameters of `SingleSendMail` of a message, without the common ones. */
  private _paramsOf(wire: WireEmail): Record<string, string> {
    const { clickTrace, ipPoolId, unsubscribeLinkType, unsubscribeFilterLevel } = this.resolved();
    const [tag] = wire.tags;
    const headers = Object.keys(wire.headers).length === 0 ? undefined : wire.headers;
    // Action and Version are headers of signature V3 (x-acs-action, x-acs-version).
    const params: Record<string, string | undefined> = {
      // The sender address configured in DirectMail; its name goes in FromAlias.
      AccountName: wire.from.address,
      AddressType: '1',
      // Not the reply-to address of the console: the message's own, in ReplyAddress.
      ReplyToAddress: 'false',
      ToAddress: wire.to.map((a) => a.address).join(','),
      // Required, and ignored with a template: the template's id stands in for a missing one.
      Subject: wire.subject ?? wire.template?.id,
      HtmlBody: wire.html,
      TextBody: wire.text,
      Template:
        wire.template === undefined ? undefined : JSON.stringify(this._templateOf(wire.template)),
      FromAlias: wire.from.name,
      ReplyAddress: wire.replyTo?.address,
      ReplyAddressAlias: wire.replyTo?.name,
      BccAddress: wire.bcc.length === 0 ? undefined : wire.bcc.map((a) => a.address).join(','),
      Headers: headers === undefined ? undefined : JSON.stringify(headers),
      TagName: tag,
      ClickTrace: clickTrace === undefined ? undefined : clickTrace ? '1' : '0',
      IpPoolId: ipPoolId,
      UnSubscribeLinkType: unsubscribeLinkType,
      UnSubscribeFilterLevel: unsubscribeFilterLevel,
    };
    return Object.fromEntries(
      Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined),
    );
  }
}
