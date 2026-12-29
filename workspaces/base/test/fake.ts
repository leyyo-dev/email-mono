import type { HookSet } from '@leyyo/core';
import {
  EmailBase,
  EmailSetup,
  EmailUnavailableError,
  type EmailErrorClass,
  type EmailHook,
  type EmailOptions,
  type EmailSent,
  type EmailSettings,
  type WireEmail,
} from '@leyyo/email';

/** A fake client: the messages it got, the signals it was given, and what the next call does. */
export interface FakeClient {
  readonly wires: WireEmail[];
  readonly signals: AbortSignal[];
  /** The next send throws it. */
  next?: Error | undefined;
  /** The next send waits for it. */
  gate?: Promise<void> | undefined;
  pings: number;
  isClosed: boolean;
}

/** An error of the fake library: an HTTP status, or a socket code of Node; `answer` is the provider's code. */
export type FakeLibraryError = Error & {
  readonly status?: number;
  readonly code?: string;
  readonly answer?: string;
};

/** A new error of the fake library (tests may create native errors, never extend them). */
export function fakeLibraryError(given: {
  status?: number;
  code?: string;
  answer?: string;
}): FakeLibraryError {
  return Object.assign(new Error('fake'), given);
}

/** The setup of `FakeEmail`. */
export class FakeSetup extends EmailSetup<FakeEmail, EmailOptions> {}

/** An e-mail driver over the fake client, mapped like an HTTP driver, for the tests of the base. */
export class FakeEmail extends EmailBase<FakeClient> {
  static create(name?: string): FakeSetup {
    return new FakeSetup(
      name,
      (settings, n, _library, hooks) => new FakeEmail(n, settings, hooks),
      undefined,
    );
  }

  protected constructor(
    name: string,
    settings: EmailSettings<EmailOptions, EmailOptions>,
    hooks: HookSet<EmailHook> | undefined,
  ) {
    super('fake', name, settings, undefined, hooks);
  }

  /** How many times the connection opened. */
  opens = 0;
  /** When set, `open` fails with it. */
  failOpen: Error | undefined;
  /** When set, `open` waits for it before it gives its client. */
  openGate: Promise<void> | undefined;
  /** Every client `open` gave, in order. */
  readonly openedClients: FakeClient[] = [];

  protected async open(): Promise<FakeClient> {
    this.opens++;
    if (this.failOpen !== undefined) {
      throw this.failOpen;
    }
    await this.openGate;
    const client: FakeClient = { wires: [], signals: [], pings: 0, isClosed: false };
    this.openedClients.push(client);
    return client;
  }

  protected disconnect(native: FakeClient): Promise<void> {
    native.isClosed = true;
    return Promise.resolve();
  }

  protected override pingServer(native: FakeClient): Promise<void> {
    native.pings++;
    return Promise.resolve();
  }

  protected async deliver(
    native: FakeClient,
    wire: WireEmail,
    signal: AbortSignal,
  ): Promise<EmailSent> {
    native.signals.push(signal);
    const { next, gate } = native;
    native.next = undefined;
    native.gate = undefined;
    await gate;
    if (next !== undefined) {
      throw next;
    }
    native.wires.push(wire);
    return { messageId: `fake-${String(native.wires.length)}`, accepted: wire.recipients };
  }

  protected errorClassOf(e: unknown): EmailErrorClass | undefined {
    const { status, code } = e as FakeLibraryError;
    if (this.isNetworkCode(code)) {
      return EmailUnavailableError;
    }
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }

  protected override errorReasonOf(e: unknown): string | undefined {
    return (e as FakeLibraryError).answer;
  }
}
