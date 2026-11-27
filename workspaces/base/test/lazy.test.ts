import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, connections, DeveloperError, testResets } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { EmailHost, EmailInvalidError, emails } from '@leyyo/email';
import { EmailMemory } from '@leyyo/email/testing';
import { FakeEmail } from './fake.ts';

afterEach(async () => {
  connections.$testReset();
  emails.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

const MESSAGE = { to: 'zofia.wojcik@mail.example', subject: 'Hi', text: 'Hi' };

describe('a connection opened on its first send', () => {
  test('[email-t249] it opens on its first send, once for concurrent sends; the start still checks its config; eager and EMAIL_EAGER open it at start', async () => {
    config.load({ sources: [testTool.source()] });
    const infra = testTool.infra();
    const email = FakeEmail.create().configure({ from: 'noreply@velo.example' }).attach();
    assert.equal(email.direction, 'outbound');
    const host = new EmailHost();
    await host.connect();
    // Not opened at start, and healthy while idle: its check is not run.
    assert.equal(email.isConnected, false);
    assert.equal(email.opens, 0);
    assert.equal(connections.find('email', 'main')?.isIdle, true);
    assert.ok(infra.checks.has('email-main'));
    assert.throws(() => email.native, DeveloperError);
    // A wrong message never opens it.
    await assert.rejects(email.send({ ...MESSAGE, to: [] }), EmailInvalidError);
    assert.equal(email.opens, 0);
    // Concurrent first sends share one open; the sender of the options is used.
    const sent = await Promise.all([email.send(MESSAGE), email.send(MESSAGE)]);
    assert.equal(sent.length, 2);
    assert.equal(email.opens, 1);
    assert.equal(email.native.wires[0]?.from.address, 'noreply@velo.example');
    assert.equal(connections.find('email', 'main')?.isIdle, false);
    await host.close();

    // A wrong sender stops the start, though the connection would open later.
    connections.$testReset();
    emails.$testReset();
    const wrong = FakeEmail.named('wrong').configure({ from: 'not a mailbox' }).attach();
    assert.equal(
      await testTool.rejectionCodeOf(new EmailHost().connect()),
      'leyyo.email.wrong-from',
    );
    assert.equal(wrong.opens, 0);

    // eager opens it at start; EMAIL_EAGER wins over the option, either way.
    connections.$testReset();
    emails.$testReset();
    const eager = FakeEmail.named('eager').configure({ eager: true }).attach();
    const lazy = FakeEmail.named('lazy').configure({}).attach();
    assert.equal(eager.$leyyo.isEager(), true);
    const eagerHost = new EmailHost();
    await eagerHost.connect();
    assert.equal(eager.opens, 1);
    assert.equal(lazy.opens, 0);
    await eagerHost.close();
    for (const [value, isEager] of [
      ['false', false],
      ['true', true],
    ] as const) {
      connections.$testReset();
      emails.$testReset();
      config.$testReset();
      config.load({ sources: [testTool.source({ EMAIL_EAGER: value })] });
      const area = FakeEmail.create().configure({ eager: !isEager }).attach();
      assert.equal(area.$leyyo.isEager(), isEager);
      const areaHost = new EmailHost();
      await areaHost.connect();
      assert.equal(area.opens, isEager ? 1 : 0);
      await areaHost.close();
    }
  });

  test('[email-t254] a memory connection opens at start, so its native reads at once; eager: false or EMAIL_EAGER=false leave it for its first use', async () => {
    config.load({ sources: [testTool.source()] });
    const memory = EmailMemory.create('memory').configure({}).attach();
    const lazy = EmailMemory.create('lazy').configure({ eager: false }).attach();
    assert.equal(memory.$leyyo.isEager(), true);
    assert.equal(lazy.$leyyo.isEager(), false);
    const host = new EmailHost();
    await host.connect();
    try {
      assert.equal(memory.isConnected, true);
      assert.equal(connections.find('email', 'memory')?.isIdle, false);
      assert.deepEqual(memory.native, []);
      assert.equal(lazy.isConnected, false);
      assert.equal(
        testTool.codeOf(() => lazy.native),
        'leyyo.email.not-open',
      );
    } finally {
      await host.close();
    }
    connections.$testReset();
    emails.$testReset();
    config.$testReset();
    await testResets.$testRun();

    // The area's key still wins over the default of the memory driver.
    config.load({ sources: [testTool.source({ EMAIL_EAGER: 'false' })] });
    const held = EmailMemory.create('held').configure({}).attach();
    assert.equal(held.$leyyo.isEager(), false);
  });
});
