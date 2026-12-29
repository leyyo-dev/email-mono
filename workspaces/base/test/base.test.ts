import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { connect as connectTls } from 'node:tls';
import { errorI18n, ServiceUnavailableError, BaseError } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  EMAIL_CALL_TIMEOUT_MS,
  EmailAuthenticationError,
  EmailInvalidError,
  EmailProviderError,
  EmailQuotaError,
  EmailRejectedError,
  EmailTimeoutError,
  EmailUnavailableError,
  emails,
  type EmailErrorClass,
  type EmailMessage,
} from '@leyyo/email';
import { FakeEmail, fakeLibraryError } from './fake.ts';

afterEach(() => {
  vi.useRealTimers();
  emails.$testReset();
});

const MESSAGE: EmailMessage = {
  from: 'noreply@velo.example',
  to: 'zofia.wojcik@mail.example',
  subject: 'Your rental is ready',
  text: 'Your bike waits at the branch.',
};

describe('errors of the library', () => {
  test('[email-t74] statuses and socket codes come out as the classes, the original as the cause', async () => {
    const email = FakeEmail.create().configure({}).attach();
    await email.connect();
    const cases: [{ status?: number; code?: string }, EmailErrorClass][] = [
      [{ status: 400 }, EmailRejectedError],
      [{ status: 401 }, EmailAuthenticationError],
      [{ status: 403 }, EmailAuthenticationError],
      [{ status: 409 }, EmailRejectedError],
      [{ status: 422 }, EmailRejectedError],
      [{ status: 429 }, EmailQuotaError],
      [{ status: 500 }, EmailProviderError],
      [{ status: 503 }, EmailUnavailableError],
      [{ status: 504 }, EmailTimeoutError],
      [{ code: 'ECONNREFUSED' }, EmailUnavailableError],
      [{}, EmailProviderError],
    ];
    for (const [given, cls] of cases) {
      const cause = fakeLibraryError(given);
      email.native.next = cause;
      const e = await testTool.rejectionOf(email.send(MESSAGE));
      assert.ok(e instanceof cls, JSON.stringify(given));
      testMatch.like(e.params, { connection: 'main', op: 'send' });
      assert.equal(e.$causes[0], cause);
    }
  });

  test('[email-t75] an error of the platform comes out as it is', async () => {
    const email = FakeEmail.create().configure({}).attach();
    await email.connect();
    const own = new EmailQuotaError({ connection: 'main', op: 'send' });
    email.native.next = own;
    assert.equal(await testTool.rejectionOf(email.send(MESSAGE)), own);
  });

  test('[email-t76] another error of the platform goes through the driver; unmapped, it comes out as it is', async () => {
    const email = FakeEmail.create().configure({}).attach();
    await email.connect();
    // An error of HttpClient of @leyyo/http is an error of the platform with the status.
    const mapped = Object.assign(new ServiceUnavailableError(), { status: 503 });
    email.native.next = mapped;
    const e = await testTool.rejectionOf(email.send(MESSAGE));
    assert.ok(e instanceof EmailUnavailableError);
    assert.equal(e.$causes[0], mapped);
    const unmapped = new ServiceUnavailableError();
    email.native.next = unmapped;
    assert.equal(await testTool.rejectionOf(email.send(MESSAGE)), unmapped);
  });

  test('[email-t316] a refused message answers a caller with no connection or driver, while the service reads them', async () => {
    const email = FakeEmail.create().configure({}).attach();
    await email.connect();
    email.native.next = fakeLibraryError({ status: 422 });
    const e = await testTool.rejectionOf(email.send(MESSAGE));
    assert.ok(e instanceof EmailRejectedError, String(e));
    testMatch.like(e.params, { connection: 'main', driver: 'fake', op: 'send' });
    assert.ok(e.message.includes('main'), e.message);
    const json = e.toPublicJSON();
    assert.deepEqual(json.params, { op: 'send' });
    assert.equal(json.message, 'E-mail connection was refused the message by the provider (send)');
    assert.equal(errorI18n.localize(e), json.message);
  });

  test('[email-t363] the code of the provider ends the message of the error, for the service and for a caller', async () => {
    const email = FakeEmail.create().configure({}).attach();
    await email.connect();
    email.native.next = fakeLibraryError({ status: 422, answer: '550 5.1.1' });
    const e = await testTool.rejectionOf(email.send(MESSAGE));
    assert.ok(e instanceof EmailRejectedError, String(e));
    assert.equal(e.params['reason'], '550 5.1.1');
    assert.equal(
      e.message,
      'E-mail connection main was refused the message by the provider (send): 550 5.1.1',
    );
    const json = e.toPublicJSON();
    assert.deepEqual(json.params, { op: 'send', reason: '550 5.1.1' });
    assert.equal(
      json.message,
      'E-mail connection was refused the message by the provider (send): 550 5.1.1',
    );
  });

  test('[email-t317] every error class of the package keeps the connection and the driver out of an answer', () => {
    const kept = { op: 'send', field: 'subject' };
    const params = { connection: 'main', driver: 'fake', ...kept };
    for (const cls of [
      EmailAuthenticationError,
      EmailInvalidError,
      EmailProviderError,
      EmailQuotaError,
      EmailRejectedError,
      EmailTimeoutError,
      EmailUnavailableError,
    ]) {
      const error = new cls(params);
      const json = error.toPublicJSON();
      assert.deepEqual(json.params, kept, cls.name);
      assert.ok(!json.message.includes('main') && !json.message.includes('fake'), json.message);
      assert.equal(errorI18n.localize(error), json.message, cls.name);
      assert.equal(error.params['driver'], 'fake', cls.name);
    }
  });
});

describe('what became of a failed message', () => {
  test('[email-t330] says whether it was refused, surely not sent, or may have gone', async () => {
    const email = FakeEmail.create().configure({ callTimeoutMs: 50 }).attach();
    await email.connect();
    const cases: [Error, 'refused' | 'unknown' | 'unsent'][] = [
      [fakeLibraryError({ status: 422 }), 'refused'],
      [fakeLibraryError({ status: 401 }), 'unsent'],
      [fakeLibraryError({ status: 429 }), 'unsent'],
      [fakeLibraryError({ code: 'ECONNREFUSED' }), 'unsent'],
      [fakeLibraryError({ code: 'ENOTFOUND' }), 'unsent'],
      [fakeLibraryError({ code: 'ECONNRESET' }), 'unknown'],
      [fakeLibraryError({ code: 'EPIPE' }), 'unknown'],
      [fakeLibraryError({ status: 500 }), 'unknown'],
      [fakeLibraryError({ status: 503 }), 'unknown'],
      [fakeLibraryError({ status: 504 }), 'unknown'],
    ];
    const none = { accepted: 0, refused: 0, unknown: 0, unsent: 0 };
    for (const [failure, outcome] of cases) {
      email.native.next = failure;
      const e = await testTool.rejectionOf(email.send(MESSAGE));
      assert.ok(e instanceof BaseError);
      const count = Number((e.params['recipients'] as Record<string, number>)[outcome]);
      assert.ok(count > 0, `${JSON.stringify(failure)}: ${JSON.stringify(e.params)}`);
      assert.deepEqual(e.params['recipients'], { ...none, [outcome]: count });
    }
    email.native.gate = new Promise(() => undefined);
    const late = await testTool.rejectionOf(email.send(MESSAGE));
    assert.ok(late instanceof EmailTimeoutError);
    testMatch.like(late.params, { recipients: { unsent: 0 } });
  });

  test('[email-t331] a client that does not open leaves the message unsent, also when it took too long', async () => {
    const email = FakeEmail.create().configure({}).attach();
    for (const failure of [
      fakeLibraryError({ status: 500 }),
      new EmailTimeoutError({ connection: 'main', op: 'connect' }),
    ]) {
      email.failOpen = failure;
      const e = await testTool.rejectionOf(email.send(MESSAGE));
      assert.ok(e instanceof BaseError);
      testMatch.like(e.params, { recipients: { unknown: 0 } });
    }
  });
});

describe('what became of a message whose connection failed', () => {
  const stateOf = async (email: FakeEmail, failure: Error): Promise<unknown> => {
    email.native.next = failure;
    const e = await testTool.rejectionOf(email.send(MESSAGE));
    assert.ok(e instanceof BaseError);
    const counts = e.params['recipients'] as Readonly<Record<string, number>>;
    return Object.keys(counts).find((k) => Number(counts[k]) > 0);
  };
  const refusal = (code: string, syscall?: string): Error =>
    Object.assign(new Error(code), { code, ...(syscall === undefined ? {} : { syscall }) });

  test('[email-t344] a connect that never succeeded leaves the message unsent, whatever its code; one address that may have connected does not', async () => {
    const email = FakeEmail.create().configure({}).attach();
    await email.connect();
    const all = (...errors: Error[]): Error =>
      Object.assign(new AggregateError(errors), { code: 'ETIMEDOUT' });
    const timedOut = refusal('ETIMEDOUT', 'connect');
    const cases: [Error, 'unknown' | 'unsent'][] = [
      [timedOut, 'unsent'],
      [refusal('ECONNRESET', 'connect'), 'unsent'],
      [all(timedOut, refusal('ECONNREFUSED', 'connect')), 'unsent'],
      [
        Object.assign(new Error('failed', { cause: all(timedOut) }), { code: 'ETIMEDOUT' }),
        'unsent',
      ],
      [refusal('ETIMEDOUT'), 'unknown'],
      [refusal('ETIMEDOUT', 'read'), 'unknown'],
      [refusal('ECONNRESET', 'read'), 'unknown'],
      [refusal('EPIPE', 'write'), 'unknown'],
      [all(timedOut, refusal('ECONNRESET', 'read')), 'unknown'],
      [all(timedOut, new Error('no code')), 'unknown'],
      [Object.assign(new Error('failed', { cause: timedOut }), { code: 'ECONNRESET' }), 'unknown'],
    ];
    for (const [index, [failure, state]] of cases.entries()) {
      assert.equal(await stateOf(email, failure), state, `case ${String(index)}`);
    }
  });

  test('[email-t345] a TLS handshake the server cut leaves the message unsent; a reset, which may come later too, does not', async () => {
    const cutBy = async (cut: (socket: Socket) => void): Promise<Error> => {
      const server = createServer((socket) => {
        socket.on('error', () => undefined);
        socket.once('data', () => {
          cut(socket);
        });
      });
      await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', resolve);
      });
      const { port } = server.address() as AddressInfo;
      const error = await new Promise<Error>((resolve) => {
        connectTls({ host: '127.0.0.1', port }).once('error', resolve);
      });
      server.close();
      return error;
    };
    const email = FakeEmail.create().configure({}).attach();
    await email.connect();
    assert.equal(await stateOf(email, await cutBy((s) => s.end())), 'unsent');
    assert.equal(await stateOf(email, await cutBy((s) => s.resetAndDestroy())), 'unknown');
    // What `node:http` says of a connection cut after the request went.
    assert.equal(await stateOf(email, refusal('ECONNRESET')), 'unknown');
  });

  test('[email-t346] sends that fail with one error are each told of their own recipients', async () => {
    const email = FakeEmail.create().configure({}).attach();
    const three = { ...MESSAGE, to: ['a@velo.example', 'b@velo.example', 'c@velo.example'] };
    const shared = new EmailUnavailableError({ connection: 'main', op: 'connect' });
    email.failOpen = shared;
    const errors = await Promise.all(
      [MESSAGE, three, MESSAGE].map((m) => testTool.rejectionOf(email.send(m))),
    );
    email.failOpen = undefined;
    await email.connect();
    for (const message of [MESSAGE, three]) {
      email.native.next = shared;
      errors.push(await testTool.rejectionOf(email.send(message)));
    }
    assert.equal(new Set(errors).size, 5);
    const counts = errors.map((e) => {
      assert.ok(e instanceof EmailUnavailableError);
      const { unknown, unsent } = e.params['recipients'] as Record<string, number>;
      return [unknown, unsent];
    });
    assert.deepEqual(counts, [
      [0, 1],
      [0, 3],
      [0, 1],
      [1, 0],
      [3, 0],
    ]);
  });
});

describe('the call limit', () => {
  test('[email-t77] a send that outlasts callTimeoutMs fails with EmailTimeoutError and its signal aborts', async () => {
    vi.useFakeTimers();
    const email = FakeEmail.create().configure({ callTimeoutMs: 500 }).attach();
    await email.connect();
    email.native.gate = new Promise(() => undefined);
    const sending = testTool.rejectionOf(email.send(MESSAGE));
    await vi.advanceTimersByTimeAsync(500);
    const e = await sending;
    assert.ok(e instanceof EmailTimeoutError);
    testMatch.like(e.params, { connection: 'main', op: 'send', $status: 504 });
    assert.equal(email.native.signals[0]?.aborted, true);
  });

  test('[email-t78] the default limit is a minute; 0 turns it off', async () => {
    vi.useFakeTimers();
    assert.equal(EMAIL_CALL_TIMEOUT_MS, 60_000);
    const email = FakeEmail.create().configure({ callTimeoutMs: 0 }).attach();
    await email.connect();
    let release = (): void => undefined;
    email.native.gate = new Promise((resolve) => {
      release = resolve;
    });
    const sending = email.send(MESSAGE);
    await vi.advanceTimersByTimeAsync(EMAIL_CALL_TIMEOUT_MS * 2);
    release();
    testMatch.like(await sending, { messageId: 'fake-1' });
    assert.equal(email.native.signals[0]?.aborted, false);
  });

  test('[email-t79] a send within the limit leaves its signal alone', async () => {
    const email = FakeEmail.create().configure({}).attach();
    await email.connect();
    testMatch.same(await email.send(MESSAGE), {
      messageId: 'fake-1',
      accepted: ['zofia.wojcik@mail.example'],
    });
    assert.equal(email.native.signals[0]?.aborted, false);
  });
});

describe('lifecycle', () => {
  test('[email-t80] native before connect is a developer error; send fails as unavailable', async () => {
    const email = FakeEmail.create().configure({}).attach();
    assert.equal(
      testTool.codeOf(() => email.native),
      'leyyo.email.not-open',
    );
    await assert.rejects(email.send(MESSAGE), EmailUnavailableError);
    await assert.rejects(email.ping(), EmailUnavailableError);
  });

  test('[email-t81] ping asks the driver; close closes the client once', async () => {
    const email = FakeEmail.create().configure({}).attach();
    await email.connect();
    const client = email.native;
    await email.ping();
    assert.equal(client.pings, 1);
    await email.close();
    await email.close();
    assert.equal(client.isClosed, true);
    assert.equal(email.isConnected, false);
  });

  test('[email-t82] the static configure and named start the chain', () => {
    const main = FakeEmail.configure({}).attach();
    const alerts = FakeEmail.named('alerts').configure({}).attach();
    assert.equal(emails.get(), main);
    assert.equal(emails.get(FakeEmail, 'alerts'), alerts);
  });
});
