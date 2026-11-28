import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  EmailAuthenticationError,
  EmailProviderError,
  EmailQuotaError,
  EmailRejectedError,
  EmailTimeoutError,
  EmailUnavailableError,
  emails,
} from '@leyyo/email';
import { EmailMemory } from '@leyyo/email/testing';
import { emailSuite, type EmailSuiteFailure } from '@leyyo/email/testing/suite';
import { veloPeople } from '@leyyo/test-velo';

/** The errors a memory connection fails with, as a test of a caller would give them. */
const ERRORS: Readonly<Record<EmailSuiteFailure, () => Error>> = {
  unavailable: () => new EmailUnavailableError({ connection: 'suite', op: 'send' }),
  authentication: () => new EmailAuthenticationError({ connection: 'suite', op: 'send' }),
  quota: () => new EmailQuotaError({ connection: 'suite', op: 'send' }),
  timeout: () => new EmailTimeoutError({ connection: 'suite', op: 'send' }),
  rejected: () => new EmailRejectedError({ connection: 'suite', op: 'send' }),
  // Anything else of a library.
  provider: () => new Error('boom'),
};

// The shared behaviour of the drivers, through the memory connection.
emailSuite(6, async () => {
  const email = EmailMemory.create('suite')
    .configure({ from: 'Velo <noreply@velo.example>' })
    .attach();
  await email.connect();
  const [zofia, lars, defne] = ['zofia-wojcik', 'lars-ostergaard', 'defne-yildirim'].map(
    (id) => veloPeople.find((p) => p.id === id)?.email ?? id,
  );
  return {
    email,
    recipients: [zofia ?? '', lars ?? '', defne ?? ''],
    failNext: (failure) => {
      email.failNext(ERRORS[failure]());
    },
    deliveries: () => email.sent.length,
    dispose: () => {
      emails.$testReset();
      return Promise.resolve();
    },
  };
});

afterEach(() => {
  emails.$testReset();
});

describe('memory connection', () => {
  test('[email-t87] keeps what it sent, answers memory-<n> and forgets on clear', async () => {
    const email = EmailMemory.create().configure({ from: 'noreply@velo.example' }).attach();
    await email.connect();
    const first = await email.send({ to: 'ada@mail.example', subject: 'One', text: '1' });
    const second = await email.send({ to: 'ada@mail.example', subject: 'Two', text: '2' });
    testMatch.same([first.messageId, second.messageId], ['memory-1', 'memory-2']);
    testMatch.same(
      email.sent.map((m) => [m.messageId, m.subject]),
      [
        ['memory-1', 'One'],
        ['memory-2', 'Two'],
      ],
    );
    email.clear();
    testMatch.same(email.sent, []);
    const third = await email.send({ to: 'ada@mail.example', subject: 'Three', text: '3' });
    assert.equal(third.messageId, 'memory-3');
    await email.close();
    assert.equal(email.last?.subject, 'Three');
  });

  test('[email-t88] failNext fails one send and keeps nothing of it', async () => {
    const email = EmailMemory.create().configure({ from: 'noreply@velo.example' }).attach();
    await email.connect();
    email.failNext(new Error('smtp said no'));
    const e = await testTool.rejectionOf(
      email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hi' }),
    );
    assert.ok(e instanceof EmailProviderError);
    testMatch.same(email.sent, []);
    await email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hi' });
    assert.equal(email.sent.length, 1);
  });

  test('[email-t89] a config source is refused: the memory connection has no config', () => {
    const setup = EmailMemory.create().configure('leyyo.email.memory.EmailMemoryConfig');
    assert.equal(
      testTool.codeOf(() => setup.attach()),
      'leyyo.core.config.no-config',
    );
  });
});
