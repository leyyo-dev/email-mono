import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, testResets } from '@leyyo/core';
import { testTool, type RecordingInfra } from '@leyyo/core/testing';
import { EmailQuotaError, emailMetrics, emails } from '@leyyo/email';
import { EmailMemory } from '@leyyo/email/testing';

afterEach(async () => {
  emailMetrics.$testReset();
  emails.$testReset();
  config.$testReset();
  // Unplugs the recorder of the core contracts (healthChecks, metricFactory, drainNeeds).
  await testResets.$testRun();
});

/**
 * The measurements of the recorder as lines of the Prometheus text format, `name{labels} value`;
 * a histogram counts its observations as `name_count`.
 */
function render(infra: RecordingInfra): string {
  const values = new Map<string, number>();
  for (const metric of infra.metrics.values()) {
    const name = metric.kind === 'histogram' ? `${metric.spec.name}_count` : metric.spec.name;
    for (const call of metric.calls) {
      const text = Object.entries(call.labels)
        .map(([k, v]) => `${k}="${v}"`)
        .join(',');
      const key = `${name}{${text}}`;
      values.set(key, (values.get(key) ?? 0) + (call.op === 'observe' ? 1 : call.value));
    }
  }
  return [...values].map(([key, value]) => `${key} ${String(value)}`).join('\n');
}

describe('[11.1] metrics', () => {
  test('[11.1.1] sends are counted by outcome and timed, labelled by connection only', async () => {
    config.load({ sources: [testTool.source()] });
    const infra = testTool.infra();
    const email = EmailMemory.create().configure({ from: 'noreply@velo.example' }).attach();
    await email.connect();
    const message = {
      to: 'secret@mail.example',
      subject: 'Secret subject',
      text: 'x',
      tags: ['secret-tag'],
    };
    await email.send(message);
    await email.send(message);
    await assert.rejects(email.send({ ...message, to: [] }));
    email.failNext(new EmailQuotaError({ connection: 'main', op: 'send' }));
    await assert.rejects(email.send(message));
    email.failNext(new Error('boom'));
    await assert.rejects(email.send(message));
    const text = render(infra);
    for (const [outcome, count] of [
      ['ok', 2],
      ['invalid', 1],
      ['quota', 1],
      ['error', 1],
    ] as const) {
      assert.ok(
        text.includes(`email_sent_total{connection="main",outcome="${outcome}"} ${String(count)}`),
        text,
      );
    }
    assert.ok(text.includes('email_send_duration_seconds_count{connection="main",outcome="ok"} 2'));
    // Never an address, a subject or a tag (inf.4.3).
    assert.ok(!text.includes('secret'));
    await email.close();
  });
});
