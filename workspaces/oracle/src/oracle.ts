import { networkErrors, type HookSet } from '@leyyo/core';
import {
  EmailAuthenticationError,
  EmailBase,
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
import type MailComposer from 'nodemailer/lib/mail-composer';
import type common from 'oci-common';
import type * as OciEmail from 'oci-emaildataplane';
import type { EmailDPClient, requests } from 'oci-emaildataplane';
import { AsyncLocalStorage } from 'node:async_hooks';
import { EmailOracleConfig, type EmailOracleOptions } from './config/oracle.config.ts';

/** The setup of `EmailOracle`: `.configure(...)`, `.attach()`. */
export class EmailOracleSetup extends EmailSetup<EmailOracle, EmailOracleOptions> {}

/** The modules the driver uses, loaded when the connection opens. */
interface OracleLibraries {
  /** `oci-common`. */
  readonly common: typeof common;
  /** `oci-emaildataplane`. */
  readonly email: typeof OciEmail;
  /** nodemailer's `MailComposer`. */
  readonly composer: typeof MailComposer;
}

/** OCI's error codes (`serviceCode` of `OciError`) that say more than the status. */
const CODES: Readonly<Record<string, EmailErrorClass>> = {
  NotAuthenticated: EmailAuthenticationError,
  NotAuthorizedOrNotFound: EmailAuthenticationError,
  RelatedResourceNotAuthorizedOrNotFound: EmailAuthenticationError,
  NotAuthorized: EmailAuthenticationError,
  TooManyRequests: EmailQuotaError,
  LimitExceeded: EmailQuotaError,
  InvalidParameter: EmailRejectedError,
  MissingParameter: EmailRejectedError,
  InternalServerError: EmailProviderError,
  ServiceUnavailable: EmailUnavailableError,
};

/**
 * Oracle Cloud (OCI) Email Delivery over `SubmitRawEmail` of its HTTPS submission API, through the
 * OCI SDK (`oci-emaildataplane`): every request is signed with the user's API signing key (OCI's
 * request signature in the `Authorization` header), which `HttpClient` of `@leyyo/http` does not
 * let a caller write (`docs/design.md`). `EmailOracle.configure(EMAIL_ORACLE_CONFIG)` reads
 * `EMAIL_ORACLE_*`, `.configure({ tenancyId, userId, fingerprint, privateKey, region,
 * compartmentId, from })` takes the options.
 *
 * The message is MIME written by nodemailer's `MailComposer` (every field: copies, reply-to,
 * headers, files, inline images); the envelope's recipients go apart, so `bcc` shows in no
 * header. The SDK tries once and has no circuit breaker here; the send's `AbortSignal` reaches its
 * `fetch`. Tags are dropped (OCI has none). Opening makes no call; it loads the OCI SDK and
 * `MailComposer` (its first send, or at start when it is eager).
 */
export class EmailOracle extends EmailBase<EmailDPClient, EmailOracleOptions> {
  /** The signal of the send on its way, for the fetch options of the SDK. */
  private readonly _signal = new AsyncLocalStorage<AbortSignal>();
  private _compartmentId = '';
  /** The modules of the SDK and `MailComposer`, loaded by the first open. */
  private _libraries: OracleLibraries | undefined;

  /** The setup of an OCI Email Delivery connection; `main` without a name. */
  static create(name?: string): EmailOracleSetup {
    return new EmailOracleSetup(
      name,
      (settings, n, _library, hooks) => new EmailOracle(n, settings, hooks),
      EmailOracleConfig,
    );
  }

  protected constructor(
    name: string,
    settings: EmailSettings<EmailOracleOptions, EmailOracleOptions>,
    hooks: HookSet<EmailHook> | undefined,
  ) {
    super('oracle', name, settings, undefined, hooks);
  }

  /**
   * The address the driver calls, for the transport policy of `@leyyo/core` (common-1660): an
   * address given in the options; the default one is the provider's `https` address.
   */
  protected override transportOf(options: EmailOracleOptions): readonly EmailTransport[] {
    return options.endpoint === undefined ? [] : [{ address: options.endpoint }];
  }

  /** Creates the SDK's client; makes no call (a policy allowing only to send reads nothing). */
  protected async open(): Promise<EmailDPClient> {
    const options = this.resolved();
    const { common, email } = await this._load();
    const provider = new common.SimpleAuthenticationDetailsProvider(
      options.tenancyId,
      options.userId,
      options.fingerprint,
      // An environment variable holds the line breaks of the key file as `\n`.
      options.privateKey.replace(/\\n/g, '\n'),
      options.passphrase ?? null,
    );
    const signal = this._signal;
    // The SDK merges these into the options of every fetch: the signal of the send on its way.
    const httpOptions = {
      get signal(): AbortSignal | undefined {
        return signal.getStore();
      },
    };
    const http = new common.FetchHttpClient(
      new common.DefaultRequestSigner(provider),
      undefined,
      httpOptions,
    );
    const client = new email.EmailDPClient(
      {
        httpClient: {
          // The SDK keeps only the `code` of a failed fetch, whose cause has it.
          send: (...given: Parameters<typeof http.send>) =>
            http.send(...given).catch((e: unknown) => {
              throw this._withCode(e);
            }),
        },
      },
      {
        // A send that failed may have been delivered: sending again is the caller's choice.
        retryConfiguration: { terminationStrategy: new common.MaxAttemptsTerminationStrategy(1) },
        // The connection's state is the base's; no second breaker of the SDK.
        circuitBreaker: new common.CircuitBreaker({ disableClientCircuitBreaker: true }),
      },
    );
    client.regionId = options.region;
    if (options.endpoint !== undefined) {
      client.endpoint = options.endpoint;
    }
    this._compartmentId = options.compartmentId;
    return client;
  }

  protected disconnect(native: EmailDPClient): Promise<void> {
    native.close();
    return Promise.resolve();
  }

  protected async deliver(
    native: EmailDPClient,
    wire: WireEmail,
    signal: AbortSignal,
  ): Promise<EmailSent> {
    this.refuseTemplate(wire);
    // The SDK signs only a string or a stream body; nodemailer's MIME is 7-bit ASCII.
    const { email } = await this._load();
    const raw = (await this._mimeOf(wire)).toString('utf8');
    const request: requests.SubmitRawEmailRequest = {
      contentType: email.requests.SubmitRawEmailRequest.ContentType.MessageRfc822,
      compartmentId: this._compartmentId,
      sender: wire.from.address,
      recipients: [...wire.recipients],
      rawMessage: raw,
      contentLength: Buffer.byteLength(raw),
    };
    const { emailRawSubmittedResponse: answer } = await this._signal.run(signal, () =>
      native.submitRawEmail(request),
    );
    const id = answer.envelopeId;
    if (typeof id !== 'string' || id === '') {
      throw new EmailProviderError({ connection: this.name, driver: this.tech, op: 'send' });
    }
    const suppressed = new Set(
      (Array.isArray(answer.suppressedRecipients) ? answer.suppressedRecipients : []).map((a) =>
        a.toLowerCase(),
      ),
    );
    return {
      messageId: id,
      accepted: wire.recipients.filter((a) => !suppressed.has(a.toLowerCase())),
    };
  }

  /** It writes the message itself, so it sends the message's own `Message-ID`. */
  protected override readonly canSetMessageId: boolean = true;

  protected errorClassOf(e: unknown): EmailErrorClass | undefined {
    if (typeof e !== 'object' || e === null) {
      return undefined;
    }
    // The signal of the send ran out.
    if ('name' in e && (e.name === 'AbortError' || e.name === 'TimeoutError')) {
      return EmailTimeoutError;
    }
    if ('statusCode' in e && typeof e.statusCode === 'number') {
      const code = 'serviceCode' in e && typeof e.serviceCode === 'string' ? e.serviceCode : '';
      return CODES[code] ?? this.classOfStatus(e.statusCode);
    }
    return this._noAnswerClassOf(e);
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    if (typeof e !== 'object' || e === null || !('serviceCode' in e)) {
      return undefined;
    }
    return typeof e.serviceCode === 'string' && e.serviceCode !== '' ? e.serviceCode : undefined;
  }

  /** An error of `fetch` with the network code of its cause as its own. */
  private _withCode(e: unknown): unknown {
    const code = networkErrors.codeOf(e);
    return code !== undefined && e instanceof Error ? Object.assign(e, { code }) : e;
  }

  /**
   * The class of an error of a request that got no answer: the SDK hands on a plain object with
   * the message of `fetch`'s error only.
   */
  private _noAnswerClassOf(e: object): EmailErrorClass | undefined {
    if ('requestEndpoint' in e) {
      const message = 'message' in e && typeof e.message === 'string' ? e.message : '';
      return /abort|timeout|timed out/i.test(message) ? EmailTimeoutError : EmailUnavailableError;
    }
    const cause = 'cause' in e ? e.cause : undefined;
    const code =
      typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined;
    return this.isNetworkCode(code) ? EmailUnavailableError : undefined;
  }

  /**
   * Loads the OCI SDK and `MailComposer` once: an application whose connection never opens never
   * loads them.
   */
  private async _load(): Promise<OracleLibraries> {
    if (this._libraries === undefined) {
      const [commonModule, email, composerModule] = await Promise.all([
        import('oci-common'),
        import('oci-emaildataplane'),
        import('nodemailer/lib/mail-composer'),
      ]);
      this._libraries = {
        common: commonModule.default,
        email,
        composer: composerModule.default,
      };
    }
    return this._libraries;
  }

  /** The message as MIME, written by nodemailer's `MailComposer`; `Bcc` only in the envelope. */
  private async _mimeOf(wire: WireContentEmail): Promise<Buffer> {
    const { composer: MailComposer } = await this._load();
    const mailbox = (a: WireAddress): string | { name: string; address: string } =>
      a.name === undefined ? a.address : { name: a.name, address: a.address };
    return new MailComposer({
      from: mailbox(wire.from),
      ...(wire.to.length === 0 ? {} : { to: wire.to.map(mailbox) }),
      ...(wire.cc.length === 0 ? {} : { cc: wire.cc.map(mailbox) }),
      ...(wire.replyTo === undefined ? {} : { replyTo: mailbox(wire.replyTo) }),
      subject: wire.subject,
      ...(wire.messageId === undefined ? {} : { messageId: wire.messageId }),
      ...(wire.text === undefined ? {} : { text: wire.text }),
      ...(wire.html === undefined ? {} : { html: wire.html }),
      attachments: wire.attachments.map((a) => ({
        filename: a.filename,
        content: Buffer.from(a.content),
        ...(a.contentType === undefined ? {} : { contentType: a.contentType }),
        ...(a.contentId === undefined ? {} : { cid: a.contentId }),
      })),
      headers: { ...wire.headers },
    })
      .compile()
      .build();
  }
}
