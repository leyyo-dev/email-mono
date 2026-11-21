import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { sourceHooks, type SourceOpened } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { emails } from '@leyyo/email';
import { EmailMemory } from '@leyyo/email/testing';

// The hooks of the area and of one connection are in the contract suite (contract.test.ts, [9.7]
// and [9.8]); this is what an e-mail connection reports.

afterEach(() => {
  emails.$testReset();
  sourceHooks.$testReset();
});

describe('[10.1] hooks (docs/hooks.md)', () => {
  test('[10.1.1] a hook object and a transport get opened and closed', async () => {
    const opened: SourceOpened[] = [];
    const transport = testTool.transport();
    emails.hook({ opened: (e) => void opened.push(e) });
    emails.hook(transport);
    const email = EmailMemory.create('alerts')
      .configure({ from: 'noreply@velo.example', callTimeoutMs: 500 })
      .attach();
    await email.connect();
    await email.close();
    await testTool.settle();
    assert.equal(opened.length, 1);
    testMatch.like(opened[0], {
      area: 'email',
      tech: 'memory',
      name: 'alerts',
      driver: 'EmailMemory',
      given: 'options',
      fields: { from: 'noreply@velo.example', callTimeoutMs: 500 },
      hasNative: false,
    });
    testMatch.same(
      transport.sent.map((s) => s.channel),
      ['email.opened', 'email.closed'],
    );
  });
});
