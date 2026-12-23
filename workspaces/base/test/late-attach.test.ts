import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import {
  type BaseError,
  config,
  connections,
  Injectable,
  OnBootstrap,
  testResets,
} from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { EmailHost, emails, EmailUnavailableError } from '@leyyo/email';
import { FakeEmail } from './fake.ts';

afterEach(async () => {
  connections.$testReset();
  emails.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

const MESSAGE = { to: 'zofia.wojcik@mail.example', subject: 'Hi', text: 'Hi' };
const OPTIONS = { from: 'noreply@velo.example' };

/** What the application's bootstrap hook of a test does; set by the test before the start. */
const steps: { bootstrap: () => Promise<void> | void } = {
  bootstrap: () => undefined,
};

/** An application class whose bootstrap hook runs after `EmailHost` opened the connections. */
@Injectable()
class AppSetup {
  @OnBootstrap({ after: [EmailHost] })
  async attach(): Promise<void> {
    await steps.bootstrap();
  }
}

function load(env: Record<string, string> = {}): void {
  config.load({ sources: [testTool.source(env, 'env')] });
}

describe('e-mail connections attached after the host took its list (record-39)', () => {
  test('[email-t313] a connection attached in a bootstrap hook after the host has its health check and opens on its first send', async () => {
    const infra = testTool.infra();
    load();
    let late: FakeEmail | undefined;
    steps.bootstrap = () => {
      late = FakeEmail.create('late').configure(OPTIONS).attach();
    };
    const lifecycle = testTool.lifecycle([EmailHost, AppSetup]);
    await lifecycle.start();
    try {
      assert.ok(late !== undefined);
      assert.equal(late.opens, 0);
      assert.equal(connections.find('email', 'late')?.isIdle, true);
      assert.ok(infra.checks.has('email-late'));
      await late.send(MESSAGE);
      assert.equal(late.opens, 1);
      assert.equal(late.native.wires.length, 1);
    } finally {
      await lifecycle.stop();
    }
  });

  test('[email-t314] an eager connection attached in a bootstrap hook that cannot open fails the start with EmailUnavailableError', async () => {
    load({ CONNECTIONS_START_TRIES: '1' });
    steps.bootstrap = () => {
      const late = FakeEmail.create('late')
        .configure({ ...OPTIONS, eager: true })
        .attach();
      late.failOpen = new EmailUnavailableError({
        connection: late.name,
        driver: late.tech,
        op: 'connect',
      });
    };
    const lifecycle = testTool.lifecycle([EmailHost, AppSetup]);
    const error = (await testTool.rejectionOf(lifecycle.start())) as BaseError;
    testMatch.like(error.params, { target: 'EmailHost', member: 'connectLate' });
    assert.ok(error.$causes[0] instanceof EmailUnavailableError, String(error.$causes[0]));
    assert.equal(lifecycle.state, 'failed');
  });

  test('[email-t315] a connection attached while the application runs opens on its first send and closes at shutdown', async () => {
    load();
    steps.bootstrap = () => undefined;
    const lifecycle = testTool.lifecycle([EmailHost, AppSetup]);
    await lifecycle.start();
    const late = FakeEmail.create('runtime').configure(OPTIONS).attach();
    let client: FakeEmail['native'] | undefined;
    try {
      await late.send(MESSAGE);
      assert.equal(late.opens, 1);
      client = late.native;
      assert.equal(client.isClosed, false);
    } finally {
      await lifecycle.stop();
    }
    assert.equal(client.isClosed, true);
    // The watch ended with the host: one attached after the shutdown is not opened.
    const after = FakeEmail.create('after')
      .configure({ ...OPTIONS, eager: true })
      .attach();
    await testTool.flush();
    assert.equal(after.opens, 0);
  });
});
