import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { Config, config, connections, Field, testResets, type HookSet } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  EmailConnectionScopeItems,
  EmailHost,
  EmailSetup,
  emails,
  type EmailConnectionScope,
  type EmailHook,
  type EmailOptions,
  type EmailSettings,
} from '@leyyo/email';
import { EmailMemory } from '@leyyo/email/testing';
import en from '../src/assets/i18n/en.json' with { type: 'json' };

afterEach(async () => {
  connections.$testReset();
  emails.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

@Config('email.test.ScopedMemoryConfig', { prefix: 'EMAIL_SCOPED_MEMORY', onDemand: true })
class ScopedMemoryConfig implements EmailOptions {
  @Field('leyyo.core.Integer')
  callTimeoutMs!: number;
}

/**
 * A memory connection with a config whose options ask for a client per request, as a driver that
 * turns its config's values (`toOptions`) might.
 */
class ScopedMemory extends EmailMemory {
  static scoped(name?: string): EmailSetup<ScopedMemory, EmailOptions, ScopedMemoryConfig> {
    return new EmailSetup<ScopedMemory, EmailOptions, ScopedMemoryConfig>(
      name,
      (settings, n, _library, hooks) => new ScopedMemory(n, settings, hooks),
      ScopedMemoryConfig,
    );
  }

  protected constructor(
    name: string,
    settings: EmailSettings<EmailOptions, ScopedMemoryConfig>,
    hooks: HookSet<EmailHook> | undefined,
  ) {
    super(name, settings, hooks);
  }

  protected override toOptions(values: EmailOptions): EmailOptions {
    return { callTimeoutMs: values.callTimeoutMs, connectionScope: 'request' };
  }
}

/** A memory connection that opens a client per request, as an edge driver would. */
class EdgeMemory extends EmailMemory {
  static edge(name?: string): EmailSetup<EdgeMemory, EmailOptions> {
    return new EmailSetup<EdgeMemory, EmailOptions>(
      name,
      (settings, n, _library, hooks) => new EdgeMemory(n, settings, hooks),
      undefined,
    );
  }

  protected override get connectionScopes(): readonly EmailConnectionScope[] {
    return ['process', 'request'];
  }
}

describe('connection scope', () => {
  test('[email-t256] a connection runs for the process; a driver without request refuses it at attach, or at start from a config; the lazy open stays', async () => {
    config.load({ sources: [testTool.source()] });
    const main = EmailMemory.create('main').configure({}).attach();
    const given = EmailMemory.create('given')
      .configure({ connectionScope: 'process', eager: false })
      .attach();
    assert.equal(main.connectionScope, 'process');
    assert.equal(given.connectionScope, 'process');
    // The scope does not change when a connection opens (dsr.3.8): read at start, opened on use.
    const host = new EmailHost();
    await host.connect();
    assert.equal(main.isConnected, true);
    assert.equal(given.isConnected, false);
    await given.ping();
    assert.equal(given.isConnected, true);
    await host.close();
    assert.equal(
      testTool.codeOf(() =>
        EmailMemory.create('edge').configure({ connectionScope: 'request' }).attach(),
      ),
      'leyyo.email.unsupported-scope',
    );

    connections.$testReset();
    emails.$testReset();
    config.$testReset();
    ScopedMemory.scoped().configure(ScopedMemoryConfig).attach();
    config.load({ sources: [testTool.source({ EMAIL_SCOPED_MEMORY_CALL_TIMEOUT_MS: '1000' })] });
    assert.equal(
      await testTool.rejectionCodeOf(new EmailHost().connect()),
      'leyyo.email.unsupported-scope',
    );
  });

  test('[email-t257] a driver that runs per request takes the request scope; every scope has a text', async () => {
    config.load({ sources: [testTool.source()] });
    const edge = EdgeMemory.edge('edge').configure({ connectionScope: 'request' }).attach();
    assert.equal(edge.connectionScope, 'request');
    const host = new EmailHost();
    await host.connect();
    // The memory driver is eager by default; under the request scope that default is ignored.
    assert.equal(edge.isConnected, false);
    await edge.ping();
    assert.equal(edge.isConnected, true);
    await host.close();

    // Never eager with the request scope, not even on a driver that is by default: `eager: true`
    // is refused at attach, `EMAIL_EAGER` at start.
    assert.equal(
      testTool.codeOf(() =>
        EdgeMemory.edge('eager').configure({ connectionScope: 'request', eager: true }).attach(),
      ),
      'leyyo.email.eager-request',
    );
    connections.$testReset();
    emails.$testReset();
    config.$testReset();
    EdgeMemory.edge('edge').configure({ connectionScope: 'request' }).attach();
    config.load({ sources: [testTool.source({ EMAIL_EAGER: 'true' }, 'env')] });
    assert.equal(
      await testTool.rejectionCodeOf(new EmailHost().connect()),
      'leyyo.email.eager-request',
    );

    const texts = (en as Record<string, Record<string, string> | undefined>)[
      'leyyo.email.EmailConnectionScope'
    ];
    testMatch.same(Object.keys(texts ?? {}).sort(), [...EmailConnectionScopeItems].sort());
  });
});
