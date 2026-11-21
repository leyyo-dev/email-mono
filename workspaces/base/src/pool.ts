import { DeveloperError, type HookTransport, type HookAddOptions, testResets } from '@leyyo/core';
import { EMAIL_DEFAULT_NAME, type EmailBase } from './base.ts';
import { emailHooks, type EmailHook } from './hooks.ts';

/**
 * A class of e-mail connections, abstract ones included. Only its prototype and name are needed, so
 * classes with a protected constructor (every driver) fit too.
 */
export interface EmailBaseClass<D extends EmailBase> {
  /** The prototype every connection of the class has. */
  readonly prototype: D;
  /** The class name, for messages. */
  readonly name: string;
}

/** The e-mail connections of the process, by name. */
export interface EmailPool {
  /**
   * The connection of the name (`main` when none is given).
   * @throws {DeveloperError} `leyyo.email.not-found` when there is none.
   */
  get(name?: string): EmailBase;
  /**
   * The connection of the name, typed by its class (`main` when no name is given).
   * @throws {DeveloperError} `leyyo.email.not-found` when there is none, `leyyo.email.wrong-class`
   * when it is of another class.
   */
  get<D extends EmailBase>(cls: EmailBaseClass<D>, name?: string): D;
  /** The connection of the name, or `undefined`. */
  find(name?: string): EmailBase | undefined;
  /** Every connection, in the order they were attached. */
  list(): EmailBase[];
  /**
   * Attaches a hook (`docs/hooks.md` of leyyo/common-mono): an `EmailHook`, or a transport whose
   * `send` takes `email.opened` and `email.closed`. Every hook gets every event; secrets of the
   * driver's config go out as digests made with `options.digestKey`, else they are left out.
   * It reaches every connection without hooks of its own (`.hook(...)` of its setup); with
   * `options.override` also those, and their own hooks are skipped then. Only the application
   * attaches.
   * @throws {DeveloperError} `leyyo.core.pool.attach-in-construction`,
   * `leyyo.core.pool.attach-from-package`.
   */
  hook(hook: EmailHook | HookTransport, options?: HookAddOptions): void;
  /** Only for tests: forgets every connection, setup and hook without closing them. */
  $testReset(): void;
  /**
   * Members only leyyo packages use.
   * @internal
   */
  readonly $leyyo: EmailPoolLeyyo;
}

/**
 * The members of `EmailPool` only leyyo packages use: its `$leyyo` view.
 * @internal
 */
interface EmailPoolLeyyo {
  /** Remembers a setup until it is attached. */
  track(setup: object): void;

  /** Forgets a setup that was built outside the pool (`EmailSetup.$leyyo.build()`). */
  untrack(setup: object): void;

  /**
   * Adds an attached connection.
   * @throws {DeveloperError} `leyyo.email.duplicate-name`.
   */
  add(setup: object, connection: EmailBase): void;

  /**
   * Attaches every setup left without `.attach()`, in the order they were created; the host calls
   * it before it opens the connections.
   */
  verify(): void;
}

/** The pool with the methods the package uses itself; not exported from the package. */
class EmailPoolImpl implements EmailPool {
  private _view: EmailPoolLeyyo | undefined;

  /**
   * Members only leyyo packages use.
   * @internal
   */
  get $leyyo(): EmailPoolLeyyo {
    this._view ??= {
      track: (setup) => {
        this._track(setup);
      },
      untrack: (setup) => {
        this._untrack(setup);
      },
      add: (setup, connection) => {
        this._add(setup, connection);
      },
      verify: () => {
        this._verify();
      },
    };
    return this._view;
  }

  private readonly _connections = new Map<string, EmailBase>();
  private readonly _pending = new Set<object>();

  /** The connection of the name. */
  get(name?: string): EmailBase;
  /** The connection of the name, typed by its class. */
  get<D extends EmailBase>(cls: EmailBaseClass<D>, name?: string): D;
  get<D extends EmailBase>(clsOrName?: string | EmailBaseClass<D>, name?: string): EmailBase | D {
    const cls = typeof clsOrName === 'string' ? undefined : clsOrName;
    const given = (typeof clsOrName === 'string' ? clsOrName : name) ?? EMAIL_DEFAULT_NAME;
    const found = this._connections.get(given);
    if (found === undefined) {
      throw new DeveloperError('leyyo.email.not-found', 'No e-mail connection of this name', {
        name: given,
        hint: 'Only the connections the application attached (or set up and built at start) are in the pool.',
        fix: `Attach it in the setup of the application: EmailSmtp.named('${given}').configure({ ... }).attach(), or ask for a name it has.`,
      });
    }
    if (cls !== undefined && !Object.prototype.isPrototypeOf.call(cls.prototype, found)) {
      throw new DeveloperError(
        'leyyo.email.wrong-class',
        'The e-mail connection of this name is of another class',
        {
          name: given,
          expected: cls.name,
          actual: found.constructor.name,
          hint: 'The pool holds one connection per name; the class asked for must be its driver class or a parent of it.',
          fix: `Ask for emails.get(${found.constructor.name}, '${given}'), or attach a ${cls.name} under another name.`,
        },
      );
    }
    return found;
  }

  find(name = EMAIL_DEFAULT_NAME): EmailBase | undefined {
    return this._connections.get(name);
  }

  list(): EmailBase[] {
    return [...this._connections.values()];
  }

  hook(hook: EmailHook | HookTransport, options?: HookAddOptions): void {
    emailHooks.add(hook, options);
  }

  $testReset(): void {
    this._connections.clear();
    this._pending.clear();
    emailHooks.$testReset();
  }

  /** Remembers a setup until it is attached. */
  private _track(setup: object): void {
    this._pending.add(setup);
  }

  /** Forgets a setup that was built outside the pool (`EmailSetup.$leyyo.build()`). */
  private _untrack(setup: object): void {
    this._pending.delete(setup);
  }

  /**
   * Adds an attached connection.
   * @throws {DeveloperError} `leyyo.email.duplicate-name`.
   */
  private _add(setup: object, connection: EmailBase): void {
    this._pending.delete(setup);
    if (this._connections.has(connection.name)) {
      throw new DeveloperError(
        'leyyo.email.duplicate-name',
        'An e-mail connection of this name is already attached',
        {
          name: connection.name,
          hint: 'Names are unique in the pool; a second connection of one name would hide the first.',
          fix: "Give each connection its own name: EmailSmtp.named('reports').configure({ ... }), or attach the setup once.",
        },
      );
    }
    this._connections.set(connection.name, connection);
  }

  /**
   * Attaches every setup left without `.attach()`, in the order they were created; the host calls
   * it before it opens the connections.
   */
  private _verify(): void {
    for (const setup of [...this._pending]) {
      (setup as { attach(): unknown }).attach();
    }
  }
}

/** The e-mail connections of the process: `emails.get('reports')`. */
export const emails: EmailPool = new EmailPoolImpl();

// Back to the start in a test: testResets.$testRun() of @leyyo/core.
testResets.register('leyyo.email.emails', () => {
  emails.$testReset();
});
