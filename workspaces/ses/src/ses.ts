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
  type WireAddress,
  type WireEmail,
  type EmailTransport,
} from '@leyyo/email';
import type * as Sesv2 from '@aws-sdk/client-sesv2';
import type {
  EmailContent,
  SendEmailCommandInput,
  SESv2Client,
  SESv2ClientConfig,
} from '@aws-sdk/client-sesv2';
import { awsCredentials } from '@leyyo/cloud-aws';
import { EmailSesConfig, type EmailSesOptions } from './config/ses.config.ts';

/**
 * The library's own options of `.native(...)`: the SDK's client config (`credentials` as a
 * provider, `logger`, `useFipsEndpoint`, ...). The endpoint, the
 * attempts (`maxAttempts`, `retryStrategy`) and the request handler are the driver's, and the
 * region and the credentials (`@leyyo/cloud-aws`) the options' when they give them; given here,
 * they are overridden and the open warns.
 */
export type EmailSesNative = SESv2ClientConfig;

/** The setup of `EmailSes`: `.configure(...)`, `.native(...)` with the SDK's config, `.attach()`. */
export class EmailSesSetup extends EmailSetup<
  EmailSes,
  EmailSesOptions,
  EmailSesOptions,
  EmailSesNative
> {}

/** How long connecting may take when the options give no `connectTimeoutMs`. */
const CONNECT_TIMEOUT_MS = 10_000;

/** The keys of `.native(...)` that never count; the region and the credentials do without the option. */
const OWNED: readonly string[] = ['endpoint', 'maxAttempts', 'retryStrategy', 'requestHandler'];

/** The error names of SES and of AWS (`name` of the SDK's error) and their classes. */
const NAMES: Readonly<Record<string, EmailErrorClass>> = {
  // The message.
  MessageRejected: EmailRejectedError,
  BadRequestException: EmailRejectedError,
  // The setup: the sender, the account, the configuration set, the credentials.
  MailFromDomainNotVerifiedException: EmailAuthenticationError,
  AccountSuspendedException: EmailAuthenticationError,
  NotFoundException: EmailAuthenticationError,
  AccessDeniedException: EmailAuthenticationError,
  UnrecognizedClientException: EmailAuthenticationError,
  InvalidClientTokenId: EmailAuthenticationError,
  InvalidSignatureException: EmailAuthenticationError,
  SignatureDoesNotMatch: EmailAuthenticationError,
  ExpiredTokenException: EmailAuthenticationError,
  CredentialsProviderError: EmailAuthenticationError,
  // A limit of the account.
  TooManyRequestsException: EmailQuotaError,
  LimitExceededException: EmailQuotaError,
  SendingPausedException: EmailQuotaError,
  ThrottlingException: EmailQuotaError,
  // AWS itself.
  ServiceUnavailable: EmailUnavailableError,
  ServiceUnavailableException: EmailUnavailableError,
  InternalFailure: EmailProviderError,
  // The SDK's own time limit, and the signal of the send.
  TimeoutError: EmailTimeoutError,
  AbortError: EmailTimeoutError,
};

/** Whether a name is plain ASCII, so a header carries it as it is. */
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;

/** The longest `TemplateData` SES takes, in characters. */
const MAX_TEMPLATE_DATA = 262_144;

/**
 * Amazon SES over `SendEmail` of its API v2, through the AWS SDK (`@aws-sdk/client-sesv2`): the
 * API needs SigV4 signing, which only the SDK does well (`docs/design.md`).
 * `EmailSes.configure(EMAIL_SES_CONFIG)` reads `EMAIL_SES_*`, `.configure({ region })` takes the
 * options. Every message is a simple one (`Content.Simple`), attachments and inline images
 * included; SES writes the MIME. Opening makes no call (a sending-only policy may allow nothing
 * else), so `ping` only checks that the connection is open. The SDK tries every call once. The SDK
 * is loaded when the connection opens (its first send, or at start when it is eager).
 */
export class EmailSes extends EmailBase<SESv2Client, EmailSesOptions, EmailSesOptions> {
  private readonly _options: EmailSesNative;
  private _configurationSet: string | undefined;
  /** The SDK module, loaded by the first open. */
  private _sdk: typeof Sesv2 | undefined;

  /** The setup of an SES connection; `main` without a name. */
  static create(name?: string): EmailSesSetup {
    return new EmailSesSetup(
      name,
      (settings, n, library, hooks) => new EmailSes(n, settings, library, hooks),
      EmailSesConfig,
    );
  }

  /**
   * Takes the name, the settings, the SDK's config of `.native(...)` and the hooks; `tech` names
   * the driver, `ses` unless a driver of an SES-compatible API extends this one (`yandex`).
   */
  protected constructor(
    name: string,
    settings: EmailSettings<EmailSesOptions, EmailSesOptions>,
    library: EmailSesNative | undefined,
    hooks: HookSet<EmailHook> | undefined,
    tech = 'ses',
  ) {
    super(tech, name, settings, library, hooks);
    this._options = library ?? {};
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: EmailSesOptions): readonly EmailTransport[] {
    return options.endpoint === undefined ? [] : [{ address: options.endpoint }];
  }

  /**
   * Makes the client; the credentials of the options (`@leyyo/cloud-aws`) win over those of
   * `.native(...)`.
   * @throws {DeveloperError} `leyyo.cloud.aws.*` when the credential options don't fit together.
   */
  protected async open(): Promise<SESv2Client> {
    const options = this.resolved();
    const { region, endpoint } = options;
    const credentials = awsCredentials.sdkProviderOf(options);
    this.warnOwned(this._options, [
      ...OWNED,
      ...(region === undefined ? [] : ['region']),
      ...(credentials === undefined ? [] : ['credentials']),
    ]);
    const own = { ...this._options };
    // The transport policy checks only the endpoint of the options.
    delete own.endpoint;
    // It would win over `maxAttempts`, and a send that failed may have been delivered.
    delete own.retryStrategy;
    const connectMs = options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
    const callMs = options.callTimeoutMs ?? EMAIL_CALL_TIMEOUT_MS;
    this._configurationSet = options.configurationSetName;
    // Loaded on the first open: an application whose connection never opens never loads the SDK.
    const sdk = (this._sdk ??= await import('@aws-sdk/client-sesv2'));
    return new sdk.SESv2Client({
      ...own,
      ...(region === undefined ? {} : { region }),
      ...(endpoint === undefined ? {} : { endpoint }),
      ...(credentials === undefined ? {} : { credentials }),
      // A send that failed may have been delivered: sending again is the caller's choice.
      maxAttempts: 1,
      requestHandler: {
        ...(connectMs === 0 ? {} : { connectionTimeout: connectMs }),
        ...(callMs === 0 ? {} : { requestTimeout: callMs }),
      },
    });
  }

  protected disconnect(native: SESv2Client): Promise<void> {
    native.destroy();
    return Promise.resolve();
  }

  protected async deliver(
    native: SESv2Client,
    wire: WireEmail,
    signal: AbortSignal,
  ): Promise<EmailSent> {
    const { SendEmailCommand } = this._loaded();
    // The SDK reads them once for all sends at a time: each one waits for them itself, so it is
    // told of its own time and the message is `unsent` until they are there.
    await this.preparing(() => native.config.credentials());
    const answer = await native.send(new SendEmailCommand(this._inputOf(wire)), {
      abortSignal: signal,
    });
    const id = answer.MessageId;
    if (id === undefined || id === '') {
      throw new EmailProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    return { messageId: id, accepted: wire.recipients };
  }

  protected errorClassOf(e: unknown): EmailErrorClass | undefined {
    if (typeof e !== 'object' || e === null) {
      return undefined;
    }
    if ('code' in e && this.isNetworkCode(e.code)) {
      return EmailUnavailableError;
    }
    const byName = 'name' in e && typeof e.name === 'string' ? NAMES[e.name] : undefined;
    if (byName !== undefined) {
      return byName;
    }
    // An error of the service the SDK does not know: its status.
    const status =
      '$metadata' in e && typeof e.$metadata === 'object' && e.$metadata !== null
        ? (e.$metadata as { readonly httpStatusCode?: unknown }).httpStatusCode
        : undefined;
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    // Only an error of the service (it has `$metadata`): its name is SES's code.
    if (typeof e !== 'object' || e === null || !('$metadata' in e) || !('name' in e)) {
      return undefined;
    }
    return typeof e.name === 'string' ? e.name : undefined;
  }

  /**
   * The SDK module, loaded by `open`; a client exists only after it.
   * @throws {EmailUnavailableError} before the first open (never, as `deliver` needs a client).
   */
  private _loaded(): typeof Sesv2 {
    if (this._sdk === undefined) {
      throw new EmailUnavailableError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    return this._sdk;
  }

  /** The input of `SendEmail`: a simple message or a stored template, its files as attachments. */
  private _inputOf(wire: WireEmail): SendEmailCommandInput {
    const tags = wire.tags.map((t) => this._tagOf(t));
    return {
      FromEmailAddress: this._mailboxOf(wire.from),
      Destination: {
        ...(wire.to.length === 0 ? {} : { ToAddresses: wire.to.map((a) => this._mailboxOf(a)) }),
        ...(wire.cc.length === 0 ? {} : { CcAddresses: wire.cc.map((a) => this._mailboxOf(a)) }),
        ...(wire.bcc.length === 0 ? {} : { BccAddresses: wire.bcc.map((a) => this._mailboxOf(a)) }),
      },
      ...(wire.replyTo === undefined ? {} : { ReplyToAddresses: [this._mailboxOf(wire.replyTo)] }),
      Content: this._contentOf(wire),
      ...(tags.length === 0 ? {} : { EmailTags: tags }),
      ...(this._configurationSet === undefined
        ? {}
        : { ConfigurationSetName: this._configurationSet }),
    };
  }

  /**
   * The content of a message: `Simple` with its own subject and bodies, or `Template` with the
   * name (or the ARN) of a template stored in SES and its data as JSON; the subject is the
   * template's (SES takes none next to it).
   * @throws {EmailInvalidError} for a subject next to a template, or data longer than SES takes.
   */
  private _contentOf(wire: WireEmail): EmailContent {
    const headers = Object.entries(wire.headers).map(([Name, Value]) => ({ Name, Value }));
    const extras = {
      ...(headers.length === 0 ? {} : { Headers: headers }),
      ...(wire.attachments.length === 0
        ? {}
        : {
            Attachments: wire.attachments.map((a) => ({
              FileName: a.filename,
              RawContent: a.content,
              ...(a.contentType === undefined ? {} : { ContentType: a.contentType }),
              ...(a.contentId === undefined
                ? {}
                : { ContentDisposition: 'INLINE' as const, ContentId: a.contentId }),
            })),
          }),
    };
    if (wire.template === undefined) {
      return {
        Simple: {
          Subject: { Data: wire.subject, Charset: 'UTF-8' },
          Body: {
            ...(wire.text === undefined ? {} : { Text: { Data: wire.text, Charset: 'UTF-8' } }),
            ...(wire.html === undefined ? {} : { Html: { Data: wire.html, Charset: 'UTF-8' } }),
          },
          ...extras,
        },
      };
    }
    const refuse = (field: string): never => {
      throw new EmailInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.subject !== undefined) {
      refuse('subject');
    }
    const { id, data } = wire.template;
    const json = JSON.stringify(data);
    if (json.length > MAX_TEMPLATE_DATA) {
      refuse('template');
    }
    return {
      Template: {
        ...(id.startsWith('arn:') ? { TemplateArn: id } : { TemplateName: id }),
        TemplateData: json,
        ...extras,
      },
    };
  }

  /**
   * A mailbox as SES takes it: `"Name" <address>`, a name that is not ASCII as an encoded word
   * (SES does not encode it itself).
   * @see RFC 2047
   */
  private _mailboxOf(a: WireAddress): string {
    if (a.name === undefined || PRINTABLE_ASCII.test(a.name)) {
      return a.formatted;
    }
    return `=?UTF-8?B?${Buffer.from(a.name).toString('base64')}?= <${a.address}>`;
  }

  /** A tag as SES takes it: `kind=receipt` is the name and the value, `rental` is `rental=true`. */
  private _tagOf(tag: string): { Name: string; Value: string } {
    const at = tag.indexOf('=');
    return at === -1
      ? { Name: tag, Value: 'true' }
      : { Name: tag.slice(0, at), Value: tag.slice(at + 1) };
  }
}
