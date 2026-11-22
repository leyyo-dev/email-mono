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
  EMAIL_SPARKPOST_BASE_URL,
  EMAIL_SPARKPOST_CONFIG,
  EMAIL_SPARKPOST_EU_BASE_URL,
  EmailSparkpost,
  EmailSparkpostConfig,
} from '@leyyo/email-sparkpost';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { answerOf, errorOf } from './sparkpost-api.ts';

const api = useFakeApi(() => answerOf(1));

afterEach(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A SparkPost connection to the fake API, open. */
async function connected(): Promise<EmailSparkpost> {
  attachFetch();
  const email = EmailSparkpost.configure({
    apiKey: 'sp-test',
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
  html: '<p>Your bike waits.</p><img src="cid:logo">',
  attachments: [
    { filename: 'rental.txt', content: 'Rental R-1001', contentType: 'text/plain' },
    {
      filename: 'logo.png',
      content: new Uint8Array([137, 80, 78, 71]),
      contentType: 'image/png',
      contentId: 'logo',
    },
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
  test('[email-t203] posts a transmission with the key and answers results.id', async () => {
    const before = api.requests().length;
    const email = await connected();
    const sent = await email.send(MESSAGE);
    // No call at connect.
    assert.equal(api.requests().length, before + 1);
    assert.equal(sent.messageId, '11235813213455891');
    const request = api.requests().at(-1);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/api/v1/transmissions');
    assert.equal(
      request.headers.authorization,
      `Basic ${Buffer.from('sp-test:').toString('base64')}`,
    );
    assert.equal(request.headers['correlation-id'], undefined);
    const tags = ['rental', 'receipt'];
    testMatch.same(request.body, {
      recipients: [
        { address: { email: 'zofia.wojcik@mail.example', name: 'Zofia Wójcik' }, tags },
        { address: { email: 'ada@mail.example' }, tags },
        {
          address: {
            email: 'lars.ostergaard@velo.example',
            name: 'Lars Østergaard',
            header_to: 'zofia.wojcik@mail.example',
          },
          tags,
        },
        { address: { email: 'audit@velo.example', header_to: 'zofia.wojcik@mail.example' }, tags },
      ],
      content: {
        from: { email: 'noreply@velo.example', name: 'Velo Rentals' },
        subject: 'Your rental is ready',
        text: 'Your bike waits.',
        html: '<p>Your bike waits.</p><img src="cid:logo">',
        reply_to: 'support@velo.example',
        headers: {
          'X-Rental-Id': 'R-1001',
          CC: '"Lars Østergaard" <lars.ostergaard@velo.example>',
        },
        attachments: [
          {
            name: 'rental.txt',
            type: 'text/plain',
            data: Buffer.from('Rental R-1001').toString('base64'),
          },
        ],
        inline_images: [{ name: 'logo', type: 'image/png', data: 'iVBORw==' }],
      },
    });
  });

  test('[email-t204] no to never reaches SparkPost; no accepted recipient is a rejection', async () => {
    const email = await connected();
    const before = api.requests().length;
    const e = await testTool.rejectionOf(
      email.send({ to: [], bcc: 'audit@velo.example', subject: 'Hi', text: 'Hello' }),
    );
    assert.ok(e instanceof EmailInvalidError);
    assert.equal(e.params['field'], 'to');
    assert.equal(api.requests().length, before);
    const message = { to: 'zofia.wojcik@mail.example', subject: 'Hi', text: 'Hello' };
    api.next.push(answerOf(2, 0));
    await assert.rejects(email.send(message), EmailRejectedError);
    api.next.push({ body: { results: {} } });
    await assert.rejects(email.send(message), EmailProviderError);
  });

  test('[email-t205] a stored template: template_id, substitution_data, the rest in override', async () => {
    const email = await connected();
    await email.send({
      ...TEMPLATED,
      cc: 'lars.ostergaard@velo.example',
      replyTo: 'support@velo.example',
      subject: 'Welcome',
      headers: { 'X-Rental-Id': 'R-1001' },
    });
    const body = api.requests().at(-1)?.body as Record<string, unknown>;
    testMatch.same(body['content'], { template_id: 'welcome' });
    testMatch.same(body['substitution_data'], { name: 'Zofia', bikes: 2 });
    testMatch.same(body['override'], {
      from: { email: 'noreply@velo.example', name: 'Velo Rentals' },
      reply_to: 'support@velo.example',
      // No CC header: SparkPost takes none in override.
      headers: { 'X-Rental-Id': 'R-1001', Subject: 'Welcome' },
    });
    const before = api.requests().length;
    const e = await testTool.rejectionOf(
      email.send({ ...TEMPLATED, attachments: [{ filename: 'a.txt', content: 'a' }] }),
    );
    assert.ok(e instanceof EmailInvalidError);
    assert.equal(e.params['field'], 'attachments');
    assert.equal(api.requests().length, before);
  });
});

describe('errors', () => {
  test('[email-t206] the codes of SparkPost first, then the status', async () => {
    const email = await connected();
    const cases: [number, unknown, EmailErrorClass][] = [
      [401, { errors: [{ message: 'Unauthorized.' }] }, EmailAuthenticationError],
      [403, { errors: [{ message: 'Forbidden.' }] }, EmailAuthenticationError],
      [400, errorOf(400, '7001', 'Unconfigured Sending Domain').body, EmailAuthenticationError],
      [400, errorOf(400, '1100', 'DKIM key not verified').body, EmailAuthenticationError],
      [420, errorOf(420, '2101', 'Exceed Sending Limit').body, EmailQuotaError],
      [420, {}, EmailQuotaError],
      [422, errorOf(422, '1400', 'Invalid data format/type').body, EmailRejectedError],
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

  test('[email-t207] a server nothing listens on is unavailable', async () => {
    attachFetch();
    const email = EmailSparkpost.configure({ apiKey: 'k', baseUrl: 'http://127.0.0.1:9' }).attach();
    await email.connect();
    await assert.rejects(
      email.send({
        from: 'noreply@velo.example',
        to: 'zofia.wojcik@mail.example',
        subject: 'Hi',
        text: 'Hello',
      }),
      EmailUnavailableError,
    );
  });
});

describe('package', () => {
  test('[email-t208] the config and the default addresses', () => {
    assert.equal(EMAIL_SPARKPOST_CONFIG, 'leyyo.email.sparkpost.EmailSparkpostConfig');
    assert.equal(EMAIL_SPARKPOST_BASE_URL, 'https://api.sparkpost.com');
    assert.equal(EMAIL_SPARKPOST_EU_BASE_URL, 'https://api.eu.sparkpost.com');
    assert.equal(typeof EmailSparkpostConfig, 'function');
  });
});
