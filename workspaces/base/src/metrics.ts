import { metricFactory, testResets, type MetricCounter, type MetricHistogram } from '@leyyo/core';

/**
 * How a send ended: `ok`, or the error class it failed with (`invalid`, `rejected`, `quota`,
 * `timeout`, `unavailable`, `authentication`, `error` for any other).
 */
export type EmailOutcome =
  'ok' | 'invalid' | 'rejected' | 'quota' | 'timeout' | 'unavailable' | 'authentication' | 'error';

/**
 * The Prometheus metrics of the e-mail connections, created through `metricFactory` of
 * `@leyyo/core` at their first use: `email_sent_total` (the sends, by connection and outcome) and
 * `email_send_duration_seconds` (how long they took). Nothing is measured until the application
 * plugs a metrics package into the core. Never labelled by an address, a subject or a tag.
 */
export interface EmailMetrics {
  /** Counts a send by how it ended and records how long it took. */
  measured(connection: string, outcome: EmailOutcome, seconds: number): void;
  /** Only for tests: forgets the metrics; they are created again at their first use. */
  $testReset(): void;
}

/** The metrics, once created. */
interface EmailMetricSet {
  readonly sent: MetricCounter;
  readonly duration: MetricHistogram;
}

class EmailMetricsImpl implements EmailMetrics {
  private _metrics: EmailMetricSet | undefined;

  measured(connection: string, outcome: EmailOutcome, seconds: number): void {
    const metrics = this._create();
    metrics.sent.inc({ connection, outcome });
    metrics.duration.observe({ connection, outcome }, seconds);
  }

  $testReset(): void {
    this._metrics = undefined;
  }

  /** Creates the metrics in `metricFactory` once. */
  private _create(): EmailMetricSet {
    this._metrics ??= {
      sent: metricFactory.createCounter({
        name: 'email_sent_total',
        help: 'Messages an e-mail connection was asked to send, by how the send ended',
        labelNames: ['connection', 'outcome'],
      }),
      duration: metricFactory.createHistogram({
        name: 'email_send_duration_seconds',
        help: 'How long a send of an e-mail connection took',
        labelNames: ['connection', 'outcome'],
      }),
    };
    return this._metrics;
  }
}

/** The metrics of the e-mail connections of the process. */
export const emailMetrics: EmailMetrics = new EmailMetricsImpl();

// Back to the start in a test: testResets.$testRun() of @leyyo/core.
testResets.register('leyyo.email.metrics', () => {
  emailMetrics.$testReset();
});
