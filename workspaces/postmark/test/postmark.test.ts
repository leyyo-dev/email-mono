import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { provider } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  EmailAuthenticationError,
  EmailInvalidError,
  EmailProviderError,
  EmailQuotaError,
  EmailRejectedError,
  EmailUnavailableError,
  emails,
  type EmailErrorClass,
  type EmailMessage,
} from '@leyyo/email';
import {
  EMAIL_POSTMARK_BASE_URL,
  EMAIL_POSTMARK_CONFIG,
  EmailPostmark,
  EmailPostmarkConfig,
} from '@leyyo/email-postmark';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { answerOf } from './postmark-api.ts';

const api = useFakeApi((request) => answerOf(request, 1));

afterEach(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Postmark connection to the fake API, open. */
async function connected(messageStream?: string): Promise<EmailPostmark> {
  attachFetch();
  const email = EmailPostmark.configure({
    serverToken: 'server-token',
    baseUrl: api.url(),
    from: 'noreply@velo.example',
    messageStream,
  }).attach();
  await email.connect();
  return email;
}

const MESSAGE: EmailMessage = {
  from: 'Velo Rentals <noreply@velo.example>',
  to: [
    { address: 'zofia.wojcik@MAIL.example', name: 'Zofia Wójcik' },
    '"Lovelace, Ada" <ada@mail.example>',
  ],
  cc: 'lars.ostergaard@velo.example',
  bcc: 'audit@velo.example',
  replyTo: 'support@velo.example',
  subject: 'Your rental is ready',
  text: 'Your bike waits.',
  html: '<p>Your bike waits.</p><img src="cid:logo">',
  attachments: [
    { filename: 'rental.txt', content: 'Rental R-1001', contentType: 'text/plain' },
    { filename: 'logo.png', content: new Uint8Array([137, 80, 78, 71]), contentId: 'logo' },
  ],
  headers: { 'X-Rental-Id': 'R-1001' },
  tags: ['rental', 'receipt'],
};

/** A message with a template of the provider instead of its own content. */
const TEMPLATED: EmailMessage = {
  from: 'Velo Rentals <noreply@velo.example>',
  to: 'zofia.wojcik@mail.example',
  template: { id: 'welcome', data: { name: 'Zofia', bikes: 2 } },
};

describe('the request', () => {
  test('[email-t159] checks the token at connect, posts the message and answers MessageID', async () => {
    const email = await connected('receipts');
    const sent = await email.send(MESSAGE);
    assert.equal(sent.messageId, 'pm-1');
    const [server, send] = api.requests();
    testMatch.like(server, { method: 'GET', path: '/server' });
    assert.equal(server?.headers['x-postmark-server-token'], 'server-token');
    assert.equal(send?.method, 'POST');
    assert.equal(send.path, '/email');
    assert.equal(send.headers['x-postmark-server-token'], 'server-token');
    assert.equal(send.headers.authorization, undefined);
    assert.equal(send.headers['correlation-id'], undefined);
    testMatch.same(send.body, {
      From: '"Velo Rentals" <noreply@velo.example>',
      To: '"Zofia Wójcik" <zofia.wojcik@mail.example>, "Lovelace, Ada" <ada@mail.example>',
      Cc: 'lars.ostergaard@velo.example',
      Bcc: 'audit@velo.example',
      ReplyTo: 'support@velo.example',
      Subject: 'Your rental is ready',
      HtmlBody: '<p>Your bike waits.</p><img src="cid:logo">',
      TextBody: 'Your bike waits.',
      Headers: [{ Name: 'X-Rental-Id', Value: 'R-1001' }],
      Attachments: [
        {
          Name: 'rental.txt',
          Content: Buffer.from('Rental R-1001').toString('base64'),
          ContentType: 'text/plain',
        },
        {
          Name: 'logo.png',
          Content: 'iVBORw==',
          ContentType: 'application/octet-stream',
          ContentID: 'cid:logo',
        },
      ],
      // Postmark keeps one tag.
      Tag: 'rental',
      MessageStream: 'receipts',
    });
  });

  test('[email-t160] ping reads the server; a refused token stops the connect', async () => {
    const email = await connected();
    await email.ping();
    testMatch.like(api.requests().at(-1), { method: 'GET', path: '/server' });
    api.next.push({ status: 401, body: { ErrorCode: 10, Message: 'Bad token' } });
    const wrong = EmailPostmark.named('wrong')
      .configure({ serverToken: 'wrong', baseUrl: api.url() })
      .attach();
    await assert.rejects(wrong.connect(), EmailAuthenticationError);
  });

  test('[email-t161] no to never reaches Postmark; a 200 with an error code fails by its code', async () => {
    const email = await connected();
    const e = await testTool.rejectionOf(
      email.send({ to: [], cc: 'audit@velo.example', subject: 'Hi', text: 'Hello' }),
    );
    assert.ok(e instanceof EmailInvalidError);
    assert.equal(e.params['field'], 'to');
    const message = { to: 'zofia.wojcik@mail.example', subject: 'Hi', text: 'Hello' };
    api.next.push({ body: { ErrorCode: 406, Message: 'Inactive recipient' } });
    await assert.rejects(email.send(message), EmailRejectedError);
    api.next.push({ body: { ErrorCode: 0 } });
    await assert.rejects(email.send(message), EmailProviderError);
  });

  test('[email-t162] a template goes to /email/withTemplate by alias or numeric id; a subject is refused', async () => {
    const email = await connected();
    await email.send(TEMPLATED);
    let request = api.requests().at(-1);
    assert.equal(request?.path, '/email/withTemplate');
    let body = request.body as Record<string, unknown>;
    testMatch.like(body, {
      TemplateAlias: 'welcome',
      TemplateModel: { name: 'Zofia', bikes: 2 },
    });
    assert.equal(body['Subject'], undefined);
    assert.equal(body['TemplateId'], undefined);
    await email.send({ ...TEMPLATED, template: { id: '3615' } });
    request = api.requests().at(-1);
    body = request?.body as Record<string, unknown>;
    testMatch.like(body, { TemplateId: 3615, TemplateModel: {} });
    const before = api.requests().length;
    const e = await testTool.rejectionOf(email.send({ ...TEMPLATED, subject: 'Welcome' }));
    assert.ok(e instanceof EmailInvalidError);
    assert.equal(e.params['field'], 'subject');
    assert.equal(api.requests().length, before);
  });
});

describe('errors', () => {
  test('[email-t163] the error codes of Postmark first, then the status; the code is the reason', async () => {
    const email = await connected();
    const cases: [number, unknown, EmailErrorClass][] = [
      [401, { ErrorCode: 10 }, EmailAuthenticationError],
      [422, { ErrorCode: 300 }, EmailRejectedError],
      [422, { ErrorCode: 400 }, EmailAuthenticationError],
      [422, { ErrorCode: 401 }, EmailAuthenticationError],
      [422, { ErrorCode: 405 }, EmailQuotaError],
      [422, { ErrorCode: 406 }, EmailRejectedError],
      [422, { ErrorCode: 412 }, EmailAuthenticationError],
      [422, { ErrorCode: 1480 }, EmailAuthenticationError],
      [422, { ErrorCode: 403 }, EmailRejectedError],
      [429, {}, EmailQuotaError],
      [500, { ErrorCode: 101 }, EmailProviderError],
      [503, { ErrorCode: 100 }, EmailUnavailableError],
    ];
    for (const [status, body, cls] of cases) {
      api.next.push({ status, body });
      const e = await testTool.rejectionOf(email.send(MESSAGE));
      assert.ok(e instanceof cls, `${String(status)} ${JSON.stringify(body)}: ${String(e)}`);
      // The code of Postmark is the reason a caller sees (email-22).
      const code = (body as { ErrorCode?: number }).ErrorCode;
      assert.equal(e.params['reason'], code === undefined ? undefined : String(code));
      testMatch.like(e.params, { connection: 'main', driver: 'postmark', op: 'send' });
    }
  });

  test('[email-t164] a server nothing listens on stops the connect as unavailable', async () => {
    attachFetch();
    const email = EmailPostmark.configure({
      serverToken: 't',
      baseUrl: 'http://127.0.0.1:9',
    }).attach();
    await assert.rejects(email.connect(), EmailUnavailableError);
  });
});

describe('package', () => {
  test('[email-t165] the config and the default address', () => {
    assert.equal(EMAIL_POSTMARK_CONFIG, 'leyyo.email.postmark.EmailPostmarkConfig');
    assert.equal(EMAIL_POSTMARK_BASE_URL, 'https://api.postmarkapp.com');
    assert.equal(typeof EmailPostmarkConfig, 'function');
  });
});
