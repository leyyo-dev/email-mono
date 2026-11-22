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
  EMAIL_BREVO_BASE_URL,
  EMAIL_BREVO_CONFIG,
  EmailBrevo,
  EmailBrevoConfig,
} from '@leyyo/email-brevo';
import { answerOf } from './brevo-api.ts';
import { attachFetch, useFakeApi } from './fake-api.ts';

const api = useFakeApi((request) => answerOf(request, 1));

afterEach(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Brevo connection to the fake API, open. */
async function connected(): Promise<EmailBrevo> {
  attachFetch();
  const email = EmailBrevo.configure({
    apiKey: 'xkeysib-test',
    baseUrl: api.url(),
    from: 'noreply@velo.example',
  }).attach();
  await email.connect();
  return email;
}

const MESSAGE: EmailMessage = {
  from: 'Velo Rentals <noreply@velo.example>',
  to: [{ address: 'zofia.wojcik@MAIL.example', name: 'Zofia Wójcik' }, 'ada@mail.example'],
  cc: 'Lars Østergaard <lars.ostergaard@velo.example>',
  bcc: 'audit@velo.example',
  replyTo: 'support@velo.example',
  subject: 'Your rental is ready',
  text: 'Your bike waits.',
  html: '<p>Your bike waits.</p>',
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
  test('[email-t104] checks the key at connect, posts the message and answers messageId', async () => {
    const email = await connected();
    const sent = await email.send(MESSAGE);
    assert.equal(sent.messageId, '<br-1@smtp-relay.mailin.fr>');
    const [account, send] = api.requests().slice(-2);
    testMatch.like(account, { method: 'GET', path: '/v3/account' });
    assert.equal(account?.headers['api-key'], 'xkeysib-test');
    assert.equal(send?.method, 'POST');
    assert.equal(send.path, '/v3/smtp/email');
    assert.equal(send.headers['api-key'], 'xkeysib-test');
    assert.equal(send.headers.authorization, undefined);
    assert.equal(send.headers['correlation-id'], undefined);
    testMatch.same(send.body, {
      sender: { email: 'noreply@velo.example', name: 'Velo Rentals' },
      to: [
        { email: 'zofia.wojcik@mail.example', name: 'Zofia Wójcik' },
        { email: 'ada@mail.example' },
      ],
      cc: [{ email: 'lars.ostergaard@velo.example', name: 'Lars Østergaard' }],
      bcc: [{ email: 'audit@velo.example' }],
      replyTo: { email: 'support@velo.example' },
      subject: 'Your rental is ready',
      htmlContent: '<p>Your bike waits.</p>',
      textContent: 'Your bike waits.',
      attachment: [
        { name: 'rental.txt', content: Buffer.from('Rental R-1001').toString('base64') },
        { name: 'logo.png', content: 'iVBORw==' },
      ],
      headers: { 'X-Rental-Id': 'R-1001' },
      tags: ['rental', 'receipt'],
    });
  });

  test('[email-t105] ping reads the account; a refused key stops the connect', async () => {
    const email = await connected();
    await email.ping();
    testMatch.like(api.requests().at(-1), { method: 'GET', path: '/v3/account' });
    api.next.push({ status: 401, body: { code: 'unauthorized', message: 'Key not found' } });
    const wrong = EmailBrevo.named('wrong')
      .configure({ apiKey: 'wrong', baseUrl: api.url() })
      .attach();
    await assert.rejects(wrong.connect(), EmailAuthenticationError);
  });

  test('[email-t106] a message without to never reaches Brevo; an answer without an id fails', async () => {
    const email = await connected();
    const before = api.requests().length;
    const e = await testTool.rejectionOf(
      email.send({ to: [], cc: 'audit@velo.example', subject: 'Hi', text: 'Hello' }),
    );
    assert.ok(e instanceof EmailInvalidError);
    assert.equal(e.params['field'], 'to');
    assert.equal(api.requests().length, before);
    api.next.push({ status: 201, body: {} });
    await assert.rejects(
      email.send({ to: 'zofia.wojcik@mail.example', subject: 'Hi', text: 'Hello' }),
      EmailProviderError,
    );
  });

  test('[email-t107] a template goes as a numeric templateId and params; another id is refused', async () => {
    const email = await connected();
    await email.send({ ...TEMPLATED, template: { id: '17', data: { name: 'Zofia' } } });
    const body = api.requests().at(-1)?.body as Record<string, unknown>;
    testMatch.like(body, { templateId: 17, params: { name: 'Zofia' } });
    assert.equal(body['subject'], undefined);
    assert.equal(body['htmlContent'], undefined);
    const before = api.requests().length;
    const e = await testTool.rejectionOf(email.send(TEMPLATED));
    assert.ok(e instanceof EmailInvalidError);
    assert.equal(e.params['field'], 'template');
    assert.equal(api.requests().length, before);
  });
});

describe('errors', () => {
  test('[email-t108] the codes of Brevo first, then the status', async () => {
    const email = await connected();
    const cases: [number, unknown, EmailErrorClass][] = [
      [401, { code: 'unauthorized' }, EmailAuthenticationError],
      [400, { code: 'unauthorized' }, EmailAuthenticationError],
      [403, { code: 'permission_denied' }, EmailAuthenticationError],
      [400, { code: 'account_under_validation' }, EmailAuthenticationError],
      [402, { code: 'not_enough_credits' }, EmailQuotaError],
      [400, { code: 'invalid_parameter' }, EmailRejectedError],
      [400, { code: 'missing_parameter' }, EmailRejectedError],
      [400, { code: 'duplicate_request' }, EmailRejectedError],
      [429, {}, EmailQuotaError],
      [500, {}, EmailProviderError],
      [503, {}, EmailUnavailableError],
    ];
    for (const [status, body, cls] of cases) {
      api.next.push({ status, body });
      const e = await testTool.rejectionOf(email.send(MESSAGE));
      assert.ok(e instanceof cls, `${String(status)} ${JSON.stringify(body)}: ${String(e)}`);
    }
  });

  test('[email-t109] a server nothing listens on stops the connect as unavailable', async () => {
    attachFetch();
    const email = EmailBrevo.configure({ apiKey: 'k', baseUrl: 'http://127.0.0.1:9' }).attach();
    await assert.rejects(email.connect(), EmailUnavailableError);
  });
});

describe('package', () => {
  test('[email-t110] the config and the default address', () => {
    assert.equal(EMAIL_BREVO_CONFIG, 'leyyo.email.brevo.EmailBrevoConfig');
    assert.equal(EMAIL_BREVO_BASE_URL, 'https://api.brevo.com');
    assert.equal(typeof EmailBrevoConfig, 'function');
  });
});
