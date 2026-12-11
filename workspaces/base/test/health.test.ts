import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, connections, ServiceUnavailableError, testResets } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  EmailAuthenticationError,
  EmailHost,
  EmailInvalidError,
  EmailQuotaError,
  EmailUnavailableError,
  emails,
} from '@leyyo/email';
import { EmailMemory } from '@leyyo/email/testing';
import { FakeEmail } from './fake.ts';

afterEach(async () => {
  connections.$testReset();
  emails.$testReset();
  config.$testReset();
  // Unplugs the recorder of the core contracts (healthChecks, metricFactory, drainNeeds).
  await testResets.$testRun();
});

const MESSAGE = { to: 'ada@mail.example', subject: 'Hi', text: 'Hi' };

/** An optional memory connection opened by a host. */
async function opened(): Promise<{ email: EmailMemory; host: EmailHost }> {
  config.load({ sources: [testTool.source()] });
  const email = EmailMemory.create('alerts')
    .configure({ from: 'noreply@velo.example' })
    .optional()
    .attach();
  const host = new EmailHost();
  await host.connect();
  return { email, host };
}

describe('health checks', () => {
  test('[email-t83] every connection gets a non-critical check in healthChecks of the core', async () => {
    config.load({ sources: [testTool.source()] });
    const infra = testTool.infra();
    EmailMemory.create().configure({}).attach();
    const host = new EmailHost();
    await host.connect();
    const check = infra.checks.get('email-main');
    assert.ok(check !== undefined);
    assert.equal(check.critical, false);
    await check.check(new AbortController().signal);
    await host.close();
  });

  test('[email-t286] the check of an optional connection never opened answers UP and idle, without opening it; a required one is opened by its check', async () => {
    config.load({ sources: [testTool.source()] });
    const infra = testTool.infra();
    const email = FakeEmail.create()
      .configure({ from: 'noreply@velo.example' })
      .optional()
      .attach();
    const needed = FakeEmail.create('needed').configure({ from: 'noreply@velo.example' }).attach();
    const host = new EmailHost();
    await host.connect();
    try {
      const check = infra.checks.get('email-main');
      assert.ok(check !== undefined);
      testMatch.like(await check.check(new AbortController().signal), {
        status: 'UP',
        details: { connection: 'idle' },
      });
      assert.equal(email.opens, 0);
      assert.equal(email.isConnected, false);
      // A required connection left idle is opened by its check, so a server that is down reads
      // DOWN before the first send.
      assert.equal(needed.opens, 0);
      const neededCheck = infra.checks.get('email-needed');
      assert.ok(neededCheck !== undefined);
      // The check resolves (UP) with what the ping gives, nothing.
      assert.equal(await neededCheck.check(new AbortController().signal), undefined);
      assert.equal(needed.opens, 1);
      assert.equal(needed.isConnected, true);
    } finally {
      await host.close();
    }
  });

  test('[email-t84] a refused credential, a quota or an invalid message leaves the connection up', async () => {
    const { email, host } = await opened();
    email.failNext(new EmailAuthenticationError({ connection: 'alerts', op: 'send' }));
    await assert.rejects(email.send(MESSAGE), EmailAuthenticationError);
    email.failNext(new EmailQuotaError({ connection: 'alerts', op: 'send' }));
    await assert.rejects(email.send(MESSAGE), EmailQuotaError);
    await assert.rejects(email.send({ ...MESSAGE, to: [] }), EmailInvalidError);
    assert.equal(connections.find('email', 'alerts')?.isUp, true);
    await host.close();
  });

  test('[email-t85] an unavailable provider marks it down; one of another service does not', async () => {
    const { email, host } = await opened();
    const foreign = new ServiceUnavailableError();
    email.failNext(foreign);
    assert.equal(await testTool.rejectionOf(email.send(MESSAGE)), foreign);
    assert.equal(connections.find('email', 'alerts')?.isUp, true);
    email.failNext(new EmailUnavailableError({ connection: 'alerts', op: 'send' }));
    await assert.rejects(email.send(MESSAGE), EmailUnavailableError);
    assert.equal(connections.find('email', 'alerts')?.isUp, false);
    // Down: the next send fails at once, without reaching the driver.
    await assert.rejects(email.send(MESSAGE), EmailUnavailableError);
    assert.equal(email.sent.length, 0);
    await host.close();
  });
});
