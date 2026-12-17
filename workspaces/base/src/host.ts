import {
  closing,
  connections,
  healthChecks,
  Injectable,
  type Connection,
  type ConnectionSpec,
  OnBootstrap,
  OnShutdown,
} from '@leyyo/core';
import { EmailUnavailableError } from './email-unavailable.error.ts';
import type { EmailBase } from './base.ts';
import { emails } from './pool.ts';

/**
 * Puts the e-mail connections into the lifecycle: an eager one opens at bootstrap, any other on
 * its first send; all close at shutdown.
 * Every connection gets a non-critical health check, `email-<name>`, in `healthChecks` of
 * `@leyyo/core`, and `emailMetrics` measures the sends through `metricFactory`; both report
 * once the application plugs in its infra package. Joins the application when the package is
 * imported; never call it yourself.
 */
@Injectable()
export class EmailHost {
  /**
   * Attaches the setups left without `.attach()`, reads and checks the config of every connection
   * (a wrong config stops the start, opened or not), then opens the eager ones
   * (`.configure({ eager: true })`, `EMAIL_<DRIVER>_EAGER`, `EMAIL_EAGER`). Any other connection
   * opens on its first send (its driver loads its library then), and its health check is `UP`
   * until then. A required connection that fails stops the start, an optional one (`.optional()`)
   * is tried again in the background.
   * @throws {DeveloperError} `leyyo.email.wrong-from`, `leyyo.core.config.wrong-config`.
   */
  @OnBootstrap()
  async connect(): Promise<void> {
    emails.$leyyo.verify();
    const list = emails.list();
    // Read and checked at start, also for a connection that opens later.
    list.forEach((d) => {
      d.$leyyo.verify();
    });
    const specs = list.map((d) => this._specOf(d));
    specs.forEach((s) => connections.register(s));
    await connections.startAll(specs);
    this._registerChecks();
  }

  /**
   * Closes every connection; one that fails to close is logged as a warning and does not keep the
   * others open.
   */
  @OnShutdown()
  async close(): Promise<void> {
    connections.stop('email');
    // A close builds nothing: a setup left without .attach() was never started.
    await Promise.all(
      emails.$leyyo
        .attached()
        .map((d) => closing.quietly(() => d.close(), { area: 'email', connection: d.name })),
    );
  }

  /** How `connections` opens a connection, and when (its direction, whether it is eager). */
  private _specOf(email: EmailBase): ConnectionSpec {
    return {
      area: 'email',
      name: email.name,
      open: () => email.connect(),
      probe: () => connections.probe(email),
      unavailable: () => new EmailUnavailableError({ connection: email.name, op: 'down' }),
      direction: email.direction,
      isEager: email.$leyyo.isEager(),
    };
  }

  /** A check per connection in `healthChecks` of `@leyyo/core`, once per process. */
  private _registerChecks(): void {
    for (const connection of emails.list()) {
      const name = `email-${connection.name}`;
      if (!healthChecks.has(name)) {
        healthChecks.register({
          name,
          critical: false,
          ...this._connectionOf(connection.name),
          check: () => connection.ping(),
        });
      }
    }
  }

  /** The state of a connection for its health check, once it was opened. */
  private _connectionOf(name: string): { connection?: Connection } {
    const connection = connections.find('email', name);
    return connection === undefined ? {} : { connection };
  }
}
