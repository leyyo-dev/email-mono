import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { errorTexts, ServiceUnavailableError } from '@leyyo/core';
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
    assert.equal(errorTexts.localize(e), json.message);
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
      assert.equal(errorTexts.localize(error), json.message, cls.name);
      assert.equal(error.params['driver'], 'fake', cls.name);
    }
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
