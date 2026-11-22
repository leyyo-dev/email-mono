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
  EMAIL_RESEND_BASE_URL,
  EMAIL_RESEND_CONFIG,
  EmailResend,
  EmailResendConfig,
} from '@leyyo/email-resend';
import { attachFetch, useFakeApi } from './fake-api.ts';

const api = useFakeApi(() => ({ body: { id: 're_1' } }));

afterEach(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Resend connection to the fake API, open. */
async function connected(): Promise<EmailResend> {
  attachFetch();
  const email = EmailResend.configure({
    apiKey: 're_test_key',
    baseUrl: api.url(),
    from: 'noreply@velo.example',
  }).attach();
  await email.connect();
  return email;
}

const MESSAGE: EmailMessage = {
  from: 'Velo Rentals <noreply@velo.example>',
  to: { address: 'zofia.wojcik@MAIL.example', name: 'Zofia Wójcik' },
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
  tags: ['rental', 'kind=receipt'],
};

/** A message with a template of the provider instead of its own content. */
const TEMPLATED: EmailMessage = {
  from: 'Velo Rentals <noreply@velo.example>',
  to: 'zofia.wojcik@mail.example',
  template: { id: 'welcome', data: { name: 'Zofia', bikes: 2 } },
};

describe('the request', () => {
  test('[email-t166] posts the message to /emails with the key and answers the id', async () => {
    const email = await connected();
    const sent = await email.send(MESSAGE);
    testMatch.same(sent, {
      messageId: 're_1',
      accepted: ['zofia.wojcik@mail.example', 'lars.ostergaard@velo.example', 'audit@velo.example'],
    });
    const request = api.requests().at(-1);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/emails');
    assert.equal(request.headers.authorization, 'Bearer re_test_key');
    // A third party never sees the correlation id or the baggage.
    assert.equal(request.headers['correlation-id'], undefined);
    assert.equal(request.headers['baggage'], undefined);
    testMatch.same(request.body, {
      from: '"Velo Rentals" <noreply@velo.example>',
      to: ['"Zofia Wójcik" <zofia.wojcik@mail.example>'],
      cc: ['lars.ostergaard@velo.example'],
      bcc: ['audit@velo.example'],
      reply_to: 'support@velo.example',
      subject: 'Your rental is ready',
      html: '<p>Your bike waits.</p><img src="cid:logo">',
      text: 'Your bike waits.',
      attachments: [
        {
          filename: 'rental.txt',
          content: Buffer.from('Rental R-1001').toString('base64'),
          content_type: 'text/plain',
        },
        { filename: 'logo.png', content: 'iVBORw==', content_id: 'logo' },
      ],
      headers: { 'X-Rental-Id': 'R-1001' },
      tags: [
        { name: 'rental', value: 'true' },
        { name: 'kind', value: 'receipt' },
      ],
    });
  });

  test('[email-t167] a message without to never reaches Resend; an answer without an id fails', async () => {
    const email = await connected();
    const before = api.requests().length;
    const e = await testTool.rejectionOf(
      email.send({ to: [], bcc: 'audit@velo.example', subject: 'Hi', text: 'Hello' }),
    );
    assert.ok(e instanceof EmailInvalidError);
    assert.equal(e.params['field'], 'to');
    assert.equal(api.requests().length, before);
    api.next.push({ body: {} });
    await assert.rejects(
      email.send({ to: 'zofia.wojcik@mail.example', subject: 'Hi', text: 'Hello' }),
      EmailProviderError,
    );
  });

  test('[email-t168] a template goes as template.id and its variables; the subject overrides its own', async () => {
    const email = await connected();
    await email.send({ ...TEMPLATED, subject: 'Welcome' });
    const body = api.requests().at(-1)?.body as Record<string, unknown>;
    testMatch.like(body, {
      subject: 'Welcome',
      template: { id: 'welcome', variables: { name: 'Zofia', bikes: 2 } },
    });
    assert.equal(body['html'], undefined);
    assert.equal(body['text'], undefined);
  });
});

describe('errors', () => {
  test('[email-t169] the names of Resend first, then the status', async () => {
    const email = await connected();
    const cases: [number, unknown, EmailErrorClass][] = [
      [401, { name: 'missing_api_key' }, EmailAuthenticationError],
      [403, { name: 'restricted_api_key' }, EmailAuthenticationError],
      [
        403,
        { name: 'validation_error', message: 'The domain is not verified' },
        EmailAuthenticationError,
      ],
      [403, { name: 'email_above_quota' }, EmailQuotaError],
      [429, { name: 'daily_quota_exceeded' }, EmailQuotaError],
      [422, { name: 'validation_error' }, EmailRejectedError],
      [422, { name: 'invalid_attachment' }, EmailRejectedError],
      [500, { name: 'application_error' }, EmailProviderError],
      [503, { name: 'dns_lookup_failed' }, EmailUnavailableError],
      [502, 'Bad gateway', EmailUnavailableError],
    ];
    for (const [status, body, cls] of cases) {
      api.next.push({ status, body });
      const e = await testTool.rejectionOf(email.send(MESSAGE));
      assert.ok(e instanceof cls, `${String(status)} ${JSON.stringify(body)}: ${String(e)}`);
    }
  });

  test('[email-t170] a server nothing listens on is unavailable', async () => {
    attachFetch();
    const email = EmailResend.configure({ apiKey: 'k', baseUrl: 'http://127.0.0.1:9' }).attach();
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
  test('[email-t171] the config and the default address', () => {
    assert.equal(EMAIL_RESEND_CONFIG, 'leyyo.email.resend.EmailResendConfig');
    assert.equal(EMAIL_RESEND_BASE_URL, 'https://api.resend.com');
    assert.equal(typeof EmailResendConfig, 'function');
  });
});
