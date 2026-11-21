import {
  closing,
  connections,
  healthChecks,
  Injectable,
  type Connection,
  OnBootstrap,
  OnShutdown,
} from '@leyyo/core';
import { EmailUnavailableError } from './email-unavailable.error.ts';
import { emails } from './pool.ts';

/**
 * Puts the e-mail connections into the lifecycle: they open at bootstrap and close at shutdown.
 * Every connection gets a non-critical health check, `email-<name>`, in `healthChecks` of
 * `@leyyo/core`, and `emailMetrics` measures the sends through `metricFactory`; both report
 * once the application plugs in its infra package. Joins the application when the package is
 * imported; never call it yourself.
 */
@Injectable()
export class EmailHost {
  /**
   * Attaches the setups left without `.attach()`, then opens every connection; a required one that
   * fails stops the start, an optional one (`.optional()`) is tried again in the background.
   */
  @OnBootstrap()
  async connect(): Promise<void> {
    emails.$leyyo.verify();
    await Promise.all(
      emails.list().map((d) =>
        connections.open({
          area: 'email',
          name: d.name,
          open: () => d.connect(),
          probe: () => connections.probe(d),
          unavailable: () => new EmailUnavailableError({ connection: d.name, op: 'down' }),
        }),
      ),
    );
    this._registerChecks();
  }

  /**
   * Closes every connection; one that fails to close is logged as a warning and does not keep the
   * others open.
   */
  @OnShutdown()
  async close(): Promise<void> {
    connections.stop('email');
    await Promise.all(
      emails
        .list()
        .map((d) => closing.quietly(() => d.close(), { area: 'email', connection: d.name })),
    );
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
