import {
  BaseError,
  config,
  createError,
  type ErrorClass,
  type ConnectionDirection,
  type Connection,
  connections,
  DeveloperError,
  logger,
  networkErrors,
  sourceHookTool,
  sourceSettings,
  transportPolicy,
  type TransportInsecure,
  type TransportTls,
  type HookSet,
  type SourceSettings,
} from '@leyyo/core';
import { AsyncLocalStorage } from 'node:async_hooks';
import { EmailConfig } from './config/email.config.ts';
import type { EmailConnectionScope } from './email-connection-scope.ts';
import { EmailAuthenticationError } from './email-authentication.error.ts';
import { EmailInvalidError } from './email-invalid.error.ts';
import { EmailProviderError } from './email-provider.error.ts';
import { EmailQuotaError } from './email-quota.error.ts';
import { EmailRejectedError } from './email-rejected.error.ts';
import { EmailTimeoutError } from './email-timeout.error.ts';
import { EmailUnavailableError } from './email-unavailable.error.ts';
import { emailHooks, type EmailHook } from './hooks.ts';
import type {
  EmailMessage,
  EmailRecipient,
  EmailSent,
  WireAddress,
  WireContentEmail,
  WireEmail,
  WireTemplate,
} from './message.ts';
import { emailMetrics, type EmailOutcome } from './metrics.ts';
import { wireBuilder } from './wire-builder.ts';
import { FQN } from './leyyo/namespace.ts';

/** One of the error classes a driver maps the errors of its library to. */
export type EmailErrorClass =
  | typeof EmailUnavailableError
  | typeof EmailAuthenticationError
  | typeof EmailQuotaError
  | typeof EmailTimeoutError
  | typeof EmailRejectedError
  | typeof EmailInvalidError
  | typeof EmailProviderError;

const log = logger.named(FQN.of('EmailBase'));

/** The error classes of the package, with the outcome of a send that failed with each. */
const OUTCOMES: readonly (readonly [EmailErrorClass, EmailOutcome])[] = [
  [EmailInvalidError, 'invalid'],
  [EmailRejectedError, 'rejected'],
  [EmailQuotaError, 'quota'],
  [EmailTimeoutError, 'timeout'],
  [EmailUnavailableError, 'unavailable'],
  [EmailAuthenticationError, 'authentication'],
  [EmailProviderError, 'error'],
];

/** The error classes of HTTP statuses an e-mail API answers, for `classOfStatus`. */
const STATUSES: Readonly<Record<number, EmailErrorClass>> = {
  400: EmailRejectedError,
  401: EmailAuthenticationError,
  403: EmailAuthenticationError,
  404: EmailRejectedError,
  408: EmailTimeoutError,
  413: EmailRejectedError,
  422: EmailRejectedError,
  429: EmailQuotaError,
  502: EmailUnavailableError,
  503: EmailUnavailableError,
  504: EmailTimeoutError,
};

/**
 * The network codes a connection that broke after it was made has: the request, or a part of it,
 * may have reached the provider. A connect that never succeeded may have them too
 * (`_isNeverConnected`); the other codes (`ECONNREFUSED`, `ENOTFOUND`, ...) are only of one.
 */
const MAYBE_SENT: ReadonlySet<string> = new Set([
  'ECONNRESET',
  'ECONNABORTED',
  'EPIPE',
  'ETIMEDOUT',
  'UND_ERR_SOCKET',
]);

/** The send of one message, while it runs. */
interface SendCall {
  /** Aborts at the end of `callTimeoutMs`; missing until the driver got the message. */
  signal?: AbortSignal;
  /** How much work before the message runs now (`preparing`); above 0 the message has not left. */
  preparations: number;
  /** Whether it had not left when `signal` aborted. */
  hasNotLeft?: boolean;
  /** Reads which recipients were told apart from the others (`tellRecipients`). */
  told?: (() => EmailToldRecipients) | undefined;
}

/** How many recipients of a running send the provider already refused, or surely will not get it. */
export interface EmailToldRecipients {
  readonly refused: number;
  readonly unsent: number;
}

/** The name of an e-mail connection created without one. */
export const EMAIL_DEFAULT_NAME = 'main';

/** How long a send or a ping may take when the options give no `callTimeoutMs`: 1 minute. */
export const EMAIL_CALL_TIMEOUT_MS = 60_000;

/**
 * The options every driver shares; a driver's options extend them. `0` turns a limit off.
 */
export interface EmailOptions {
  /**
   * The sender of the messages that give none: `noreply@velo.example`, `Velo <noreply@velo.example>`
   * or a mailbox object. Without it every message gives its own `from`.
   */
  readonly from?: EmailRecipient | undefined;
  /** How long connecting may take; the driver's default when missing (its README lists it). */
  readonly connectTimeoutMs?: number | undefined;
  /**
   * How long one send or ping may take, the provider's answer included: `EMAIL_CALL_TIMEOUT_MS`
   * when missing, `0` for no limit. A send that runs out of it fails with `EmailTimeoutError`; the
   * provider may still deliver the message.
   */
  readonly callTimeoutMs?: number | undefined;
  /**
   * Whether the connection opens at start. Off by default (on for the memory driver): it opens on
   * its first send (or ping), so its library is loaded and its client made only then, and a wrong
   * secret shows there. Its config is still read and checked at start. `EMAIL_EAGER` wins over it.
   */
  readonly eager?: boolean | undefined;
  /**
   * How long the client of the connection lives: `process` (default), one client for the process;
   * `request`, one client per request, only on a driver that runs per request
   * (`connectionScopes`), else a developer error (`leyyo.email.unsupported-scope`). Given in code
   * only: no driver config reads it, as it follows the runtime, not the deployment.
   * It never opens at start: with `eager: true` or `EMAIL_EAGER=true` the request scope is a
   * developer error (`leyyo.email.eager-request`).
   */
  readonly connectionScope?: EmailConnectionScope | undefined;
  /**
   * The exception of the connection from the transport policy of `@leyyo/core` (`transportPolicy`,
   * common-1660): an address of the driver that leaves the machine without verified TLS (an
   * `http://` base URL or endpoint off loopback) is refused at attach, or at start for a config,
   * unless the connection has `insecure: { reason }` (`EMAIL_<DRIVER>_INSECURE_REASON`). The
   * reason is required in `staging` and `production`; every exception is warned about once and
   * listed in the health output (`transport-exceptions`).
   */
  readonly insecure?: TransportInsecure | undefined;
}

/**
 * An address a driver opens, as it reports it to the transport policy of `@leyyo/core`
 * (`transportOf`).
 */
export interface EmailTransport {
  /** The URL or `host[:port]` the driver connects to, after its defaults. */
  readonly address: string;
  /**
   * How it is protected as the driver opens it; read from the scheme when missing: `https:` (and
   * `wss:`) is `verified`, anything else `none`.
   */
  readonly tls?: TransportTls | undefined;
  /** Whether it carries credentials (a key, a token, a signature); `true` when missing. */
  readonly hasCredentials?: boolean | undefined;
}

/**
 * Where a connection takes its settings from, given by its setup: the options themselves, or the
 * config section to read them from at bootstrap (`SourceSettings` of `@leyyo/core`).
 */
export type EmailSettings<O extends object, C extends object> = SourceSettings<O, C>;

/**
 * What only the packages of leyyo use of a connection (`nam.1.6`).
 * @internal
 */
export interface EmailBaseLeyyo<O> {
  /** The options of the connection, read from its config on the first call (after the load). */
  options(): O;
  /** What `.native(...)` gave the driver; `undefined` without it. */
  readonly library: unknown;
  /**
   * Reads the options and checks the sender, as an open would, without opening: the host calls it
   * at start, so a wrong config stops the start also for a connection that opens later.
   * @throws {ConfigLoadError}, {DeveloperError} `leyyo.core.config.wrong-config`, `leyyo.email.wrong-from`.
   */
  verify(): void;
  /**
   * Whether the connection opens at start: `EMAIL_EAGER`, else its own `eager`. Reads its options
   * (after the config load).
   */
  isEager(): boolean;
}

const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
/** The scopes of a driver that opens one client for the process. */
const PROCESS_SCOPE: readonly EmailConnectionScope[] = Object.freeze(['process']);

/**
 * A named connection to an e-mail provider: an SMTP server, or the HTTP API of a provider
 * (Resend, SendGrid, Postmark). `send` checks the message and turns it into a `WireEmail` before
 * the driver gets it, so every driver gets the same input and no invalid message reaches a
 * provider; the base gives every driver the same setup, lifecycle, health check, call limit,
 * metrics and error mapping. It opens on its first send (at bootstrap when it is eager) and the
 * lifecycle closes it at shutdown.
 */
export abstract class EmailBase<
  N = unknown,
  O extends EmailOptions = EmailOptions,
  C extends object = O,
> {
  /**
   * The setup of the connection `main`, configured: `{Driver}.configure({ ... })`. The steps after
   * it (`.native(...)`, `.hook(...)`) chain; `.attach()` is optional: it builds the connection there
   * and returns it, else the connection is built when the application starts.
   */
  static configure<S extends { configure(value: never): S }>(
    this: { create(name?: string): S },
    value: Parameters<S['configure']>[0],
  ): S {
    return this.create().configure(value);
  }

  /** The setup of a connection with a name, configured next: `{Driver}.named('alerts').configure({ ... })`. */
  static named<S extends { configure(value: never): S }>(
    this: { create(name?: string): S },
    name: string,
  ): Pick<S, 'configure'> {
    const setup = this.create(name);
    return { configure: (value) => setup.configure(value) };
  }

  /**
   * What the driver does with its provider: `outbound`, it only makes calls; nothing inbound is
   * mounted on an e-mail connection (one is a developer error at start). Read by `EmailHost` to
   * decide when the connection opens (`connections.start` of `@leyyo/core`).
   */
  static direction: ConnectionDirection = 'outbound';

  /**
   * Whether a connection of the driver opens at start when neither its own `eager` (option or
   * key) nor the area's `_EAGER` key says: off, so it opens on its first use. A memory driver
   * says `true`: it loads no library and opens nothing real, so its `native` reads right after
   * the start; `eager: false` still makes it open on its first use.
   */
  static defaultEager = false;

  /** The name of the connection, unique among the e-mail connections of the process. */
  readonly name: string;
  /** The driver, e.g. `smtp`. */
  readonly tech: string;
  private readonly _emailSettings: EmailSettings<O, C>;
  private readonly _emailLibrary: unknown;
  /** The connection's own hooks, from `.hook(...)` of its setup. */
  private readonly _emailHooks: HookSet<EmailHook> | undefined;
  private _emailResolved: O | undefined;
  /** The sender of the options, checked at start or on the first send; `null` before. */
  private _emailFrom: WireAddress | undefined | null = null;
  private _emailLeyyo: EmailBaseLeyyo<O> | undefined;
  private _native: N | undefined;
  /** The connect on its way: a second `connect` joins it, `close` waits for it. */
  private _emailConnecting: Promise<void> | undefined;
  /** The errors of messages that were surely not sent (`unsent`). */
  private readonly _unsent = new WeakSet<object>();
  /** The errors whose params say what became of one send. */
  private readonly _toldErrors = new WeakSet<object>();
  /** The send that is running, for `preparing`. */
  private readonly _sendCall = new AsyncLocalStorage<SendCall>();
  /** When the connection opened, epoch milliseconds, for the `closed` hook. */
  private _emailOpenedAt = 0;

  /**
   * Takes the driver, the name, where the settings come from and what `.native(...)` gave,
   * and the hooks `.hook(...)` gave. Options given in code are checked here; a config when it is
   * read.
   * @throws {DeveloperError} `leyyo.email.invalid-name`, `leyyo.email.unsupported-scope`,
   * `leyyo.email.eager-request`.
   */
  protected constructor(
    tech: string,
    name: string | undefined,
    settings: EmailSettings<O, C>,
    library?: unknown,
    hooks?: HookSet<EmailHook>,
  ) {
    const given = name ?? EMAIL_DEFAULT_NAME;
    if (!NAME.test(given)) {
      throw new DeveloperError(
        'leyyo.email.invalid-name',
        'An e-mail connection name is kebab-case',
        {
          name: given,
          hint: 'The name keys the connection in the pool, its config prefix and its metrics; it is lowercase kebab-case.',
          fix: "Give a kebab-case name: EmailSmtp.named('alerts').configure({ ... }), or leave it out for 'main'.",
        },
      );
    }
    this.tech = tech;
    this.name = given;
    this._emailSettings = settings;
    this._emailLibrary = library;
    this._emailHooks = hooks;
    if ('options' in settings) {
      this._checkScope(settings.options);
      this._reportTransport(settings.options);
    }
  }

  /**
   * The view of the connection for the packages of leyyo.
   * @internal
   */
  get $leyyo(): EmailBaseLeyyo<O> {
    this._emailLeyyo ??= {
      options: () => this.resolved(),
      library: this._emailLibrary,
      verify: () => {
        this._sender();
      },
      isEager: () =>
        !this._isPerRequest(this._areaSettings()?.eager) &&
        (this._areaSettings()?.eager ??
          (this.resolved().eager ??
            (this.constructor as { defaultEager?: boolean }).defaultEager) === true),
    };
    return this._emailLeyyo;
  }

  /** What the driver does with its provider: the `static direction` of its class. */
  get direction(): ConnectionDirection {
    return (this.constructor as { direction?: ConnectionDirection }).direction ?? 'outbound';
  }

  /**
   * The client of the driver's library (a transport, an `HttpClient`), for what Leyyo does not
   * offer. With `connectionScope` `process` it is one object for the process; with `request` it may
   * be the client of the current request only: read it where it is used, never keep it in a field or
   * across requests (Workers refuse a socket of another request).
   * @throws {DeveloperError} `leyyo.email.not-open` before `connect`.
   */
  get native(): N {
    if (this._native === undefined) {
      throw new DeveloperError(
        'leyyo.email.not-open',
        'The native client exists once the connection is open',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The client of the library is made when the connection opens: on its first send, at bootstrap for an eager one, or by connect().',
          fix: 'Await connection.connect() before reading native, read it after a send, or open the connection at start with .configure({ eager: true }) (EMAIL_EAGER=true).',
        },
      );
    }
    return this._native;
  }

  /**
   * How long the client of the connection lives: `process` (default), one client opened once and
   * shared by every send until shutdown, so `native` is the same object for every send; `request`,
   * one client per request (an edge driver), so `native` belongs to the request that reads it and
   * is never kept beyond it. Read from the options, so after the config is loaded for a config
   * source.
   */
  get connectionScope(): EmailConnectionScope {
    return this._scopeOf(this.resolved());
  }

  /**
   * The connection scopes the driver runs: `process` only; a driver that opens a client per
   * request adds `request`. Asked while the connection is built, so a getter, never a field.
   */
  protected get connectionScopes(): readonly EmailConnectionScope[] {
    return PROCESS_SCOPE;
  }

  /**
   * Whether the driver sends the `Message-ID` of a message (`EmailMessage.messageId`); a message
   * with one, or with an `idempotencyKey`, is refused before the call when it does not. Drivers
   * that write the message themselves (`smtp`, `gmail`, `oracle`) say yes. An application that
   * sends over any attached driver asks here before it gives a message one of them.
   */
  readonly canSetMessageId: boolean = false;

  /** Whether the connection is open. */
  get isConnected(): boolean {
    return this._native !== undefined;
  }

  /**
   * Sends a message: checks it, turns it into a `WireEmail` (the sender resolved, the addresses
   * checked, their domains in lower case), and gives it to the driver within `callTimeoutMs`.
   * Counted in `emailMetrics` by its outcome.
   * @throws {EmailInvalidError} for a wrong message, before anything is sent;
   * {EmailUnavailableError} when the connection is not open or down; the other error classes,
   * mapped from the library's error. A connection not open yet opens here (its first send);
   * concurrent first sends share one open.
   *
   * An error of a checked message says what became of it in `params.recipients`, the counts of its
   * recipients, as `@leyyo/sms` does: `refused` (the provider refused the message), `unsent`
   * (surely not sent: a refusal of the credentials or a limit, a connection never made) or
   * `unknown` (it may have gone: a timeout, a connection that broke, a 5xx).
   */
  send(message: EmailMessage): Promise<EmailSent> {
    return this._measure(async (connection) => {
      const wire = wireBuilder.build(message, this._sender(), this.name);
      if (wire.messageId !== undefined && !this.canSetMessageId) {
        throw new EmailInvalidError({
          connection: this.name,
          driver: this.tech,
          op: 'send',
          field: 'message-id',
        });
      }
      const call: SendCall = { preparations: 0 };
      try {
        // Checked first: a wrong message never opens the connection.
        await this._ensureOpen(connection);
        const native = this.getOpenNative('send');
        return await this._within('send', (signal) => {
          call.signal = signal;
          // Read as the time runs out: the work before the message ends with it.
          signal.addEventListener('abort', () => {
            call.hasNotLeft = call.preparations > 0;
          });
          return this._sendCall.run(call, () => this.deliver(native, wire, signal));
        });
      } catch (e) {
        throw this._withOutcome(e, wire.recipients.length, call);
      }
    });
  }

  /**
   * Opens the connection: `EmailHost` calls it at bootstrap for an eager connection, else its first
   * send does, after the config is loaded. Does nothing when it is open; a call while one opens
   * waits for that one. The driver loads its library here.
   * @throws {DeveloperError} `leyyo.email.wrong-from` for a `from` of the options that is no
   * mailbox; {EmailUnavailableError} and the other error classes, mapped from the library's error.
   * @param signal aborts the open (the deadline of a shared first open, `CONNECTIONS_OPEN_TIMEOUT_MS`
   * of `@leyyo/core`): it fails at once, so the next call opens again, and a client that opens
   * anyway is closed.
   */
  async connect(signal?: AbortSignal): Promise<void> {
    if (this._native !== undefined) {
      return;
    }
    // A missing or wrong config is the config's error, never one of the provider.
    this._sender();
    // One open at a time: concurrent calls share it, so the driver never opens two clients.
    const connecting = (this._emailConnecting ??= this._emailConnect(signal));
    try {
      await connecting;
    } finally {
      if (this._emailConnecting === connecting) {
        this._emailConnecting = undefined;
      }
    }
  }

  /**
   * Closes the connection; the lifecycle calls it at shutdown. Does nothing when it is closed. A
   * connect on its way is waited for, and the client it opened is closed.
   * @throws {EmailProviderError} and the other error classes, mapped from the library's error.
   */
  async close(): Promise<void> {
    // A connect on its way ends first, so the client it opens is closed here, never left open.
    await this._emailConnecting?.catch(() => undefined);
    const native = this._native;
    if (native === undefined) {
      return;
    }
    this._native = undefined;
    try {
      await this.disconnect(native);
    } catch (e) {
      throw this.mapError(e, 'close');
    } finally {
      sourceHookTool.closed(emailHooks, {
        area: 'email',
        tech: this.tech,
        name: this.name,
        openedAt: this._emailOpenedAt,
        own: this._emailHooks,
      });
    }
  }

  /**
   * The health check: the driver's cheapest call that proves the provider answers, within
   * `callTimeoutMs`; a driver without one only checks that the connection is open. A connection not
   * open yet opens here (the health check skips it while it was never opened).
   * @throws {EmailUnavailableError} when the connection is not open, and the other error classes,
   * mapped from the library's error.
   */
  async ping(): Promise<void> {
    const connection = connections.find('email', this.name);
    try {
      await this._ensureOpen(connection);
      const native = this.getOpenNative('ping');
      await this._within('ping', (signal) => this.pingServer(native, signal));
      connection?.report();
    } catch (e) {
      throw this._reported(e, 'ping', connection);
    }
  }

  /**
   * Turns an error of the library into an error class of the package, the original as its cause;
   * for errors of the native client. An error of the package's classes and a `DeveloperError` come
   * back as they are; another error of the platform (an error of `HttpClient` of `@leyyo/http`)
   * goes through the driver's `errorClassOf` first, and comes back as it is when the driver does
   * not map it.
   */
  mapError(e: unknown, op = 'native'): BaseError {
    if (e instanceof DeveloperError || OUTCOMES.some(([cls]) => e instanceof cls)) {
      return e as BaseError;
    }
    const cls = this.errorClassOf(e);
    if (cls !== undefined) {
      // The class takes none of the library error's params (its URL, its status): only these.
      const params = { connection: this.name, driver: this.tech, op };
      const reason = this.errorReasonOf(e);
      // The code stands in the message too: a list of failed work may keep nothing else.
      return reason === undefined
        ? cls.from(e, params)
        : cls.from(e, `${cls.defMessage ?? cls.name}: {{reason}}`, { ...params, reason });
    }
    return e instanceof BaseError
      ? e
      : EmailProviderError.from(e, { connection: this.name, driver: this.tech, op });
  }

  /**
   * The addresses the driver opens with `options`, after its defaults, for the transport policy of
   * `@leyyo/core` (common-1660): checked at attach for options given in code, when the config is
   * read for a config section (at start). None by default: a driver without a network, or one that
   * checks its own connection.
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the default reads nothing; drivers override it
  protected transportOf(_options: O): readonly EmailTransport[] {
    return [];
  }

  /**
   * The `insecure` option of the connection for an `HttpClient` of `@leyyo/http`, which checks its
   * `baseUrl` again when it is made: spread into its options, empty without an exception.
   */
  protected insecureOption(): { readonly insecure?: TransportInsecure } {
    const { insecure } = this.resolved();
    return insecure?.reason === undefined ? {} : { insecure };
  }

  /**
   * Reports the addresses of `transportOf` to the transport policy of `@leyyo/core`.
   * @throws {DeveloperError} `leyyo.core.transport.refused` off loopback without verified TLS and
   * without an exception, `leyyo.core.transport.no-reason` for one without a reason in `staging` or
   * `production`.
   */
  private _reportTransport(options: O): void {
    const prefix = `EMAIL_${this.tech.replace(/-/g, '_').toUpperCase()}`;
    for (const i of this.transportOf(options)) {
      if (i.address.trim() === '') {
        // A missing address is the driver's own error, at its open.
        continue;
      }
      transportPolicy.check({
        kind: this.tech,
        name: this.name,
        address: i.address,
        tls: i.tls ?? (/^(https|wss):/i.test(i.address) ? 'verified' : 'none'),
        hasCredentials: i.hasCredentials ?? true,
        insecure: options.insecure,
        setting: `the address of the e-mail connection (${prefix}_*), or ${prefix}_INSECURE_REASON`,
      });
    }
  }

  /**
   * The options, resolved once: those given in code, or the values of the config, read after the
   * config is loaded. Drivers read them when they open, never in their constructor.
   * @throws {ConfigLoadError}, {DeveloperError} `leyyo.core.config.wrong-config`,
   * `leyyo.email.unsupported-scope`, `leyyo.email.eager-request`.
   */
  protected resolved(): O {
    if (this._emailResolved === undefined) {
      const read = sourceSettings.read(this._emailSettings, { area: 'email', name: this.name });
      const options = 'options' in read ? read.options : this.toOptions(read.config);
      if (!('options' in read)) {
        // Options in code were checked at attach; a driver may turn the config's values.
        this._checkScope(options);
        this._reportTransport(options);
      }
      this._emailResolved = options;
    }
    return this._emailResolved;
  }

  /**
   * The options of a config: the config itself by default, since the config class implements the
   * options interface (`C` = `O`). A driver whose config differs (`dsr.3.5`) turns it here.
   */
  protected toOptions(values: C): O {
    return values as unknown as O;
  }

  /**
   * A token provider whose token is read as work before the message (`preparing`). What the client
   * tells it reaches the one it wraps: the time limit of the call, and with `refuse` a token the
   * service refused; without a `refuse` of the wrapped one there is none, so no client calls it.
   */
  protected preparedToken<T extends string | undefined>(
    provide: () => T | Promise<T>,
  ): () => Promise<T> {
    const read: (...given: unknown[]) => T | Promise<T> = provide;
    const prepared = (...given: unknown[]): Promise<T> => this.preparing(() => read(...given));
    const { refuse } = provide as { readonly refuse?: unknown };
    return typeof refuse === 'function'
      ? Object.assign(prepared, {
          refuse: (token: string): void => {
            Reflect.apply(refuse, provide, [token]);
          },
        })
      : prepared;
  }

  /**
   * Runs work a send needs before its message leaves (reading an access token, waiting for a
   * connection). When it fails, the message was surely not sent, whatever the error says. The same
   * when `callTimeoutMs` runs out while it runs: the send then ends here, and nothing goes.
   */
  protected async preparing<T>(work: () => T | Promise<T>): Promise<T> {
    const call = this._sendCall.getStore();
    if (call !== undefined) {
      call.preparations++;
    }
    try {
      const prepared = await work();
      call?.signal?.throwIfAborted();
      return prepared;
    } catch (e) {
      throw this.unsent(e);
    } finally {
      if (call !== undefined) {
        call.preparations--;
      }
    }
  }

  /**
   * Gives a reader of the recipients whose outcome is known apart from the rest (each one is
   * answered by itself in SMTP); it is read when the send fails, also at the end of its time.
   */
  protected tellRecipients(read: () => EmailToldRecipients): void {
    const call = this._sendCall.getStore();
    if (call !== undefined) {
      call.told = read;
    }
  }

  /** Marks an error a driver knows to be of a message that was surely not sent; gives it back. */
  protected unsent(e: unknown): unknown {
    if (typeof e === 'object' && e !== null) {
      this._unsent.add(e);
    }
    return e;
  }

  /** Whether `code` is one of Node's codes for a server that cannot be reached (`networkErrors`). */
  protected isNetworkCode(code: unknown): boolean {
    return typeof code === 'string' && networkErrors.codes.has(code);
  }

  /**
   * The error class of an HTTP status of an e-mail API, for the `errorClassOf` of an HTTP driver:
   * 401 and 403 `EmailAuthenticationError`, 429 `EmailQuotaError`, 408 and 504
   * `EmailTimeoutError`, 502 and 503 `EmailUnavailableError`, the other 4xx `EmailRejectedError`
   * (the base checked the message, so the provider refused it), anything else
   * `EmailProviderError`. A driver checks the provider's own error names first.
   */
  protected classOfStatus(status: number): EmailErrorClass {
    const known = STATUSES[status];
    if (known !== undefined) {
      return known;
    }
    return status >= 400 && status < 500 ? EmailRejectedError : EmailProviderError;
  }

  /**
   * Warns once per key that the driver sets these settings itself, over what `.native(...)` gave.
   * @param native the settings given to `.native(...)`.
   * @param owned the keys the driver sets.
   */
  protected warnOwned(native: object, owned: readonly string[]): void {
    const given = native as Readonly<Record<string, unknown>>;
    for (const key of owned) {
      if (given[key] !== undefined) {
        log.warn('an option of .native(...) is overridden by the options', {
          option: key,
          connection: this.name,
          driver: this.tech,
        });
      }
    }
  }

  /**
   * Refuses a message with a template, for a driver whose provider has no stored templates:
   * `EmailInvalidError` with `field: 'template'`, before the call. After it, `wire` has its own
   * content.
   * @throws {EmailInvalidError}
   */
  protected refuseTemplate(wire: WireEmail): asserts wire is WireContentEmail {
    if (wire.template !== undefined) {
      throw new EmailInvalidError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        field: 'template',
      });
    }
  }

  /**
   * The id of a template as a number, for a provider whose template ids are numbers (Brevo,
   * Mailjet, Tencent): digits only, a safe integer above 0.
   * @throws {EmailInvalidError} with `field: 'template'` for another id, before the call.
   */
  protected numericTemplateId(template: WireTemplate): number {
    const id = /^\d+$/.test(template.id) ? Number(template.id) : Number.NaN;
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new EmailInvalidError({
        connection: this.name,
        driver: this.tech,
        op: 'send',
        field: 'template',
      });
    }
    return id;
  }

  /** What `.native(...)` gave the driver; `undefined` without it. */
  protected get library(): unknown {
    return this._emailLibrary;
  }

  /**
   * The native client of an open connection.
   * @throws {EmailUnavailableError} when the connection is not open.
   */
  protected getOpenNative(op: string): N {
    if (this._native === undefined) {
      throw new EmailUnavailableError({ connection: this.name, driver: this.tech, op });
    }
    return this._native;
  }

  /**
   * The cheapest call that proves the provider answers, for `ping`; nothing by default, for an
   * API without a free call. `signal` aborts when `callTimeoutMs` ran out.
   */
  protected pingServer(native: N, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    return Promise.resolve(native).then(() => undefined);
  }

  /**
   * Creates the client of the library and connects; reads the options. A driver loads its library
   * here (`await import(...)`, types with `import type`), so an application whose connection never
   * opens never loads it.
   */
  protected abstract open(): Promise<N>;
  /** Closes the client of the library. */
  protected abstract disconnect(native: N): Promise<void>;
  /**
   * Sends a checked message through the client and answers the provider's id and the accepted
   * addresses. `signal` aborts when `callTimeoutMs` ran out; a driver passes it on to its client.
   */
  protected abstract deliver(native: N, wire: WireEmail, signal: AbortSignal): Promise<EmailSent>;
  /** The error class of a library error; `undefined` for `EmailProviderError`. */
  protected abstract errorClassOf(e: unknown): EmailErrorClass | undefined;

  /**
   * The provider's code of a library error (`MessageRejected`, `406`, `550 5.1.1`), the `reason` of
   * the mapped class and the end of its message, which a caller sees and lists of failed work keep;
   * never a text of the provider, an address or a text of the mail. None by default.
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the default reads nothing; drivers override it
  protected errorReasonOf(_e: unknown): string | undefined {
    return undefined;
  }

  /**
   * Opens the client, or fails as soon as `signal` aborts; a client that still opens after that is
   * closed when it arrives.
   */
  private async _openWithin(signal: AbortSignal | undefined): Promise<N> {
    if (signal === undefined) {
      return this.open();
    }
    const params = { connection: this.name, driver: this.tech, op: 'connect', reason: 'aborted' };
    if (signal.aborted) {
      throw new EmailUnavailableError(params);
    }
    const aborted = Promise.withResolvers<never>();
    const state = { isAborted: false };
    const onAbort = (): void => {
      state.isAborted = true;
      aborted.reject(new EmailUnavailableError(params));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    const opening = (async () => this.open())();
    try {
      return await Promise.race([opening, aborted.promise]);
    } catch (e) {
      if (state.isAborted) {
        // An open that fails late opened nothing; a client that fails to close is logged.
        void opening.then(
          (late) =>
            Promise.resolve()
              .then(() => this.disconnect(late))
              .catch((f: unknown) => {
                log.warn('a client that opened after its open was aborted failed to close', f, {
                  connection: this.name,
                  driver: this.tech,
                });
              }),
          () => undefined,
        );
      }
      throw e;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  /** Opens the client and reports it; the work of one `connect`, however many wait for it. */
  private async _emailConnect(signal: AbortSignal | undefined): Promise<void> {
    try {
      this._native = await this._openWithin(signal);
    } catch (e) {
      throw this.mapError(e, 'connect');
    }
    this._emailOpenedAt = Date.now();
    sourceHookTool.opened(emailHooks, {
      area: 'email',
      tech: this.tech,
      name: this.name,
      driver: this,
      settings: this._emailSettings,
      options: this.resolved(),
      library: this._emailLibrary,
      own: this._emailHooks,
    });
  }

  /**
   * The sender of the options, read and checked once.
   * @throws {ConfigLoadError}, {DeveloperError} `leyyo.core.config.wrong-config`, `leyyo.email.wrong-from`.
   */
  private _sender(): WireAddress | undefined {
    if (this._emailFrom === null) {
      this._emailFrom = this._fromOf(this.resolved().from);
    }
    return this._emailFrom;
  }

  /** `EMAIL_EAGER`, once the config is loaded. */
  /**
   * Refuses a `connectionScope` the driver does not run, and `eager: true` with the request scope.
   * @throws {DeveloperError} `leyyo.email.unsupported-scope`, `leyyo.email.eager-request`.
   */
  private _checkScope(options: O): void {
    const scope = this._scopeOf(options);
    if (this.connectionScopes.includes(scope)) {
      if (scope === 'request' && options.eager === true) {
        this._refuseEagerRequest('eager: true');
      }
      return;
    }
    const driver = this.constructor.name;
    throw new DeveloperError(
      'leyyo.email.unsupported-scope',
      `${driver} (${this.name}) does not run with the connection scope ${scope}`,
      {
        connection: this.name,
        driver: this.tech,
        scope,
        scopes: [...this.connectionScopes],
        hint: 'A client per request is for runtimes that forbid reusing a socket across requests (Cloudflare Workers); the drivers of Node.js open one client for the process.',
        fix: `Leave connectionScope out of the options of ${driver} (process), or use a driver that runs per request.`,
      },
    );
  }

  /** The `connectionScope` of the options; `process` without it. */
  private _scopeOf(options: O): EmailConnectionScope {
    return options.connectionScope ?? 'process';
  }

  /**
   * Whether the connection has the request scope, so nothing opens it at start: its client opens
   * per request.
   * @throws {DeveloperError} `leyyo.email.eager-request` when `EMAIL_EAGER` (`area`) turns it on.
   */
  private _isPerRequest(area: boolean | undefined): boolean {
    if (this._scopeOf(this.resolved()) !== 'request') {
      return false;
    }
    if (area === true) {
      this._refuseEagerRequest('EMAIL_EAGER=true');
    }
    return true;
  }

  /**
   * Refuses to open a connection with the request scope at start.
   * @throws {DeveloperError} `leyyo.email.eager-request`.
   */
  private _refuseEagerRequest(given: string): never {
    const driver = this.constructor.name;
    throw new DeveloperError(
      'leyyo.email.eager-request',
      `${driver} (${this.name}) opens a client per request and cannot open at start (${given})`,
      {
        connection: this.name,
        driver: this.tech,
        given,
        hint: 'With connectionScope request the client opens for each request and closes after it; at start there is no request, so the connection cannot be eager.',
        fix: `Leave eager out of the options of the "${this.name}" connection (or set it false) and unset EMAIL_EAGER and EMAIL_<DRIVER>_EAGER, or use connectionScope process.`,
      },
    );
  }

  private _areaSettings(): EmailConfig | undefined {
    return config.isLoaded ? config.get(EmailConfig) : undefined;
  }

  /**
   * Opens a connection left for its first use, through its state in `connections` (concurrent
   * first uses share one open). One no host registered stays closed: the call fails with
   * `EmailUnavailableError`.
   */
  private async _ensureOpen(connection: Connection | undefined): Promise<void> {
    if (connection !== undefined && this._native === undefined) {
      await connection.ensureOpen();
    }
  }

  /**
   * The sender of the options, checked.
   * @throws {DeveloperError} `leyyo.email.wrong-from`.
   */
  private _fromOf(from: EmailRecipient | undefined): WireAddress | undefined {
    if (from === undefined) {
      return undefined;
    }
    const address = wireBuilder.address(from);
    if (address === undefined) {
      throw new DeveloperError(
        'leyyo.email.wrong-from',
        'The from of an e-mail connection is no mailbox',
        {
          connection: this.name,
          driver: this.tech,
          hint: 'The from of the options is the sender of every message that gives none; it is an address, with a name or without.',
          fix: "Give an address: from: 'noreply@velo.example', 'Velo <noreply@velo.example>' or { address, name }.",
        },
      );
    }
    return address;
  }

  /**
   * Runs a send: fails at once while an optional connection is known to be down (uncounted), maps the
   * library's errors, tells the connection the result and counts it in `emailMetrics`.
   */
  private async _measure(
    work: (connection: Connection | undefined) => Promise<EmailSent>,
  ): Promise<EmailSent> {
    const connection = connections.find('email', this.name);
    // Down: fails at once, before the message is even checked.
    connection?.assertUp();
    const startedAt = performance.now();
    try {
      const sent = await work(connection);
      emailMetrics.measured(this.name, 'ok', (performance.now() - startedAt) / 1000);
      connection?.report();
      return sent;
    } catch (e) {
      const mapped = this._reported(e, 'send', connection);
      emailMetrics.measured(
        this.name,
        this._outcomeOf(mapped),
        (performance.now() - startedAt) / 1000,
      );
      throw mapped;
    }
  }

  /**
   * The error of an operation, mapped, after telling the connection: only an error of the
   * package's own classes that reached the provider, never a wrong message, nor an error that
   * reached the send from elsewhere.
   */
  private _reported(
    e: unknown,
    op: string,
    connection: { report(error?: unknown): void } | undefined,
  ): BaseError {
    const mapped = this.mapError(e, op);
    if (!(mapped instanceof EmailInvalidError) && OUTCOMES.some(([cls]) => mapped instanceof cls)) {
      connection?.report(mapped);
    }
    return mapped;
  }

  /**
   * Runs `work` within `callTimeoutMs`: at the end of it the signal aborts and the call fails with
   * `EmailTimeoutError`, whatever the driver does after.
   */
  private async _within<T>(op: string, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const limitMs = this.resolved().callTimeoutMs ?? EMAIL_CALL_TIMEOUT_MS;
    const controller = new AbortController();
    // A driver that throws before its promise fails the same way.
    const running = (async () => work(controller.signal))();
    if (limitMs === 0) {
      return running;
    }
    // A late failure of the driver, after the limit, is not left unhandled.
    running.catch(() => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new EmailTimeoutError({ connection: this.name, driver: this.tech, op }));
      }, limitMs);
    });
    try {
      return await Promise.race([running, expired]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** The error of a send, mapped, with what became of its message in `params.recipients`. */
  private _withOutcome(e: unknown, count: number, call: SendCall): BaseError {
    const mapped = this.mapError(e, 'send');
    if (mapped instanceof DeveloperError) {
      return mapped;
    }
    const hasNotLeft =
      call.signal === undefined || call.hasNotLeft === true || call.preparations > 0;
    const outcome = hasNotLeft || this._isMarked(e, 0) ? 'unsent' : this._stateOf(mapped, e);
    const { refused, unsent } = call.told?.() ?? { refused: 0, unsent: 0 };
    const recipients = { accepted: 0, refused, unknown: 0, unsent };
    recipients[outcome] += Math.max(0, count - refused - unsent);
    const own = this._ownOf(mapped);
    own.params = { ...own.params, recipients };
    return own;
  }

  /**
   * An error only this send has: several may fail with one (the open they waited for), and each
   * says what became of its own recipients. The first keeps it, the others get a copy caused by it.
   */
  private _ownOf(e: BaseError): BaseError {
    const own = this._toldErrors.has(e)
      ? createError(e.constructor as ErrorClass, e.message, e.params)
      : e;
    if (own !== e) {
      own.$causes = [e, ...e.$causes];
    }
    this._toldErrors.add(own);
    return own;
  }

  /**
   * What became of a message whose call failed: the provider refused it, or refused the call (a
   * limit, the credentials), or the connection was never made. A timeout, a connection broken once
   * made, a 5xx or anything else may have sent it.
   */
  private _stateOf(e: BaseError, raw: unknown): 'refused' | 'unsent' | 'unknown' {
    if (e instanceof EmailRejectedError) {
      return 'refused';
    }
    if (
      e instanceof EmailInvalidError ||
      e instanceof EmailQuotaError ||
      e instanceof EmailAuthenticationError
    ) {
      return 'unsent';
    }
    const isNetwork = e instanceof EmailUnavailableError || e instanceof EmailTimeoutError;
    return isNetwork && this._isNeverConnected(raw, 0) === true ? 'unsent' : 'unknown';
  }

  /** Whether an error, or one of its causes, was marked by `unsent`. */
  private _isMarked(e: unknown, depth: number): boolean {
    if (typeof e !== 'object' || e === null || depth > 5) {
      return false;
    }
    return (
      this._unsent.has(e) ||
      (e instanceof BaseError && e.$causes.some((c) => this._isMarked(c, depth + 1)))
    );
  }

  /**
   * Whether a network error, or the one that caused it, is of a connection that was never made;
   * `undefined` when there is none. Whatever does not prove it may have sent the message.
   */
  private _isNeverConnected(e: unknown, depth: number): boolean | undefined {
    if (typeof e !== 'object' || e === null || depth > 5) {
      return undefined;
    }
    const { code, cause, errors } = e as { code?: unknown; cause?: unknown; errors?: unknown };
    // A connect that tried several addresses: every one of them has to have failed.
    if (Array.isArray(errors) && errors.length > 0) {
      return errors.every((i) => this._isNeverConnected(i, depth + 1) === true);
    }
    const isOwn = typeof code === 'string' && networkErrors.codes.has(code);
    if (isOwn && (!MAYBE_SENT.has(code) || this._isConnecting(e, code))) {
      return true;
    }
    for (const inner of e instanceof BaseError ? e.$causes : [cause]) {
      // A library's error that took the code over from its cause.
      const isSame = !isOwn || (inner as { code?: unknown } | undefined)?.code === code;
      const found = isSame ? this._isNeverConnected(inner, depth + 1) : undefined;
      if (found !== undefined) {
        return found;
      }
    }
    return isOwn ? false : undefined;
  }

  /**
   * Whether Node.js says the connection broke while it was made: the `connect` call, or a TLS
   * handshake the server closed. Of the latter `node:tls` gives the address it was connecting to
   * (`host`, `port`, `localAddress`) and no `syscall`; a reset in it is a `read ECONNRESET` like
   * any later one, so it is not told.
   */
  private _isConnecting(e: object, code: string): boolean {
    if ('syscall' in e) {
      return e.syscall === 'connect';
    }
    return code === 'ECONNRESET' && 'host' in e && 'port' in e && 'localAddress' in e;
  }

  /** The outcome label of a failed send. */
  private _outcomeOf(e: BaseError): EmailOutcome {
    return OUTCOMES.find(([cls]) => e instanceof cls)?.[1] ?? 'error';
  }
}
