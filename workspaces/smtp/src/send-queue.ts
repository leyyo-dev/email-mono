/** A send that waits for its turn. */
interface Waiting {
  start(): void;
  fail(error: Error): void;
}

/**
 * Lets as many sends run at once as the transport has connections, the others wait in order. The
 * pool of nodemailer has a queue of its own, but a message in it cannot be taken back: it would be
 * sent after its send failed with a timeout. A send that ends while it waits here is never given to
 * nodemailer. One per open transport.
 */
export class SendQueue {
  private readonly _waiting = new Set<Waiting>();
  private _running = 0;
  private _closed: (() => Error) | undefined;

  /** @param _limit How many sends run at once. */
  constructor(private readonly _limit: number) {}

  /**
   * Runs `work` once a connection is free; its place is kept until the work itself ends, also when
   * nobody waits for it anymore.
   * Fails with the reason of `signal`, aborted while it waits, or an error of `close`.
   */
  async run<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    if (this._closed !== undefined) {
      throw this._closed();
    }
    if (this._running >= this._limit) {
      await this._turn(signal);
    } else {
      this._running++;
    }
    try {
      return await work();
    } finally {
      this._leave();
    }
  }

  /** Fails the sends that wait, and every later one, each with an error of its own. */
  close(error: () => Error): void {
    this._closed = error;
    for (const waiting of [...this._waiting]) {
      waiting.fail(error());
    }
  }

  /** Waits for a place, which the send that leaves hands over. */
  private _turn(signal: AbortSignal): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const done = (): void => {
        this._waiting.delete(waiting);
        signal.removeEventListener('abort', onAbort);
      };
      const waiting: Waiting = {
        start: () => {
          done();
          resolve();
        },
        fail: (error) => {
          done();
          reject(error);
        },
      };
      const onAbort = (): void => {
        waiting.fail(signal.reason as Error);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this._waiting.add(waiting);
    });
  }

  /** Hands the place to the first that waits. */
  private _leave(): void {
    const [next] = this._waiting;
    if (next === undefined) {
      this._running--;
    } else {
      next.start();
    }
  }
}
