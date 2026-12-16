import type { HookSet } from '@leyyo/core';
import {
  EmailBase,
  EmailSetup,
  type EmailErrorClass,
  type EmailHook,
  type EmailOptions,
  type EmailSent,
  type EmailSettings,
  type WireEmail,
} from '@leyyo/email';

/** The options of a memory connection: only those every driver shares (`from`, the limits). */
export type EmailMemoryOptions = EmailOptions;

/**
 * A message `EmailMemory` was asked to send, as the driver got it (its template as it was, when it
 * had one), with the id it answered: `memory-1`, `memory-2`, ...
 */
export type EmailMemoryMessage = WireEmail & {
  /** The id it answered: `memory-1`, `memory-2`, ... */
  readonly messageId: string;
};

/** The setup of `EmailMemory`: `.configure({ ... })` with options only, `.attach()`. */
export class EmailMemorySetup extends EmailSetup<EmailMemory, EmailMemoryOptions> {}

/**
 * An e-mail connection that sends nothing, for tests of code that sends mail:
 * `EmailMemory.create().configure({ from: 'noreply@velo.example' }).attach()`. It keeps every
 * message it was asked to send in `sent`, as drivers get it (checked, every address a
 * `WireAddress`), answers `memory-<n>` as the id and every recipient as accepted. `failNext(e)`
 * makes the next send fail, `failOpen(e)` every open until it is cleared, `$testDrop(e)` (only
 * for tests) the pings and sends of the open connection. It has no config: `.configure(...)`
 * takes only options (`leyyo.core.config.no-config` otherwise).
 */
export class EmailMemory extends EmailBase<EmailMemoryMessage[]> {
  /** Opens at start unless `eager: false` (or the area's `_EAGER` key) says otherwise. */
  static override defaultEager = true;

  private readonly _sent: EmailMemoryMessage[] = [];
  private _count = 0;
  private _next: Error | undefined;
  private _openError: Error | undefined;
  private _dropError: Error | undefined;

  /** The setup of a memory connection; `main` without a name. */
  static create(name?: string): EmailMemorySetup {
    return new EmailMemorySetup(
      name,
      (settings, n, _library, hooks) => new EmailMemory(n, settings, hooks),
      undefined,
    );
  }

  /** @internal */
  protected constructor(
    name: string,
    settings: EmailSettings<EmailMemoryOptions, EmailMemoryOptions>,
    hooks: HookSet<EmailHook> | undefined,
  ) {
    super('memory', name, settings, undefined, hooks);
  }

  /** The messages sent so far, oldest first; kept after `close`. */
  get sent(): readonly EmailMemoryMessage[] {
    return this._sent;
  }

  /** The last message sent; `undefined` before the first. */
  get last(): EmailMemoryMessage | undefined {
    return this._sent.at(-1);
  }

  /** Forgets the messages sent so far; the ids go on counting. */
  clear(): void {
    this._sent.length = 0;
  }

  /**
   * Makes the next send fail with `error`, after the message was checked; an error of the
   * package's classes comes out as it is, any other as `EmailProviderError` with it as the cause.
   * The message is not kept.
   */
  failNext(error: Error): void {
    this._next = error;
  }

  /**
   * Makes every open fail with `error`, as a server that cannot be reached would
   * (`EmailUnavailableError`); `undefined` lets it open again.
   */
  failOpen(error: Error | undefined): void {
    this._openError = error;
  }

  /**
   * Only for tests: makes the pings and sends of the open connection fail with `error`, as a
   * provider cut off after it opened would (`EmailUnavailableError`); `undefined` lets it answer
   * again. The connection stays open.
   */
  $testDrop(error: Error | undefined): void {
    this._dropError = error;
  }

  protected open(): Promise<EmailMemoryMessage[]> {
    return this._openError === undefined
      ? Promise.resolve(this._sent)
      : Promise.reject(this._openError);
  }

  protected disconnect(): Promise<void> {
    return Promise.resolve();
  }

  protected override pingServer(native: EmailMemoryMessage[], signal: AbortSignal): Promise<void> {
    return this._dropError === undefined
      ? super.pingServer(native, signal)
      : Promise.reject(this._dropError);
  }

  protected deliver(native: EmailMemoryMessage[], wire: WireEmail): Promise<EmailSent> {
    if (this._dropError !== undefined) {
      return Promise.reject(this._dropError);
    }
    const next = this._next;
    if (next !== undefined) {
      this._next = undefined;
      return Promise.reject(next);
    }
    this._count++;
    const messageId = wire.messageId ?? `memory-${String(this._count)}`;
    native.push({ ...wire, messageId });
    return Promise.resolve({ messageId, accepted: wire.recipients });
  }

  protected override readonly canSetMessageId: boolean = true;

  protected errorClassOf(): EmailErrorClass | undefined {
    return undefined;
  }
}
