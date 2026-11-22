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
  EMAIL_MAILTRAP_BASE_URL,
  EMAIL_MAILTRAP_CONFIG,
  EMAIL_MAILTRAP_SANDBOX_URL,
  EmailMailtrap,
  EmailMailtrapConfig,
} from '@leyyo/email-mailtrap';
import { attachFetch, useFakeApi } from './fake-api.ts';

const api = useFakeApi(() => ({ body: { success: true, message_ids: ['mt-1', 'mt-2'] } }));

afterEach(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Mailtrap connection to the fake API, open. */
async function connected(inboxId?: number): Promise<EmailMailtrap> {
  attachFetch();
  const email = EmailMailtrap.configure({
    apiToken: 'mt-test',
    inboxId,
    baseUrl: api.url(),
    from: 'noreply@velo.example',
  }).attach();
  await email.connect();
  return email;
}

const MESSAGE: EmailMessage = {
  from: 'Velo Rentals <noreply@velo.example>',
  to: [{ address: 'zofia.wojcik@MAIL.example', name: 'Zofia Wójcik' }, 'ada@mail.example'],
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
  test('[email-t144] posts the message with the token and answers the first message id', async () => {
    const before = api.requests().length;
    const email = await connected();
    const sent = await email.send(MESSAGE);
    // No call at connect.
    assert.equal(api.requests().length, before + 1);
    assert.equal(sent.messageId, 'mt-1');
    const request = api.requests().at(-1);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/api/send');
    assert.equal(request.headers.authorization, 'Bearer mt-test');
    assert.equal(request.headers['correlation-id'], undefined);
    testMatch.same(request.body, {
      from: { email: 'noreply@velo.example', name: 'Velo Rentals' },
      to: [
        { email: 'zofia.wojcik@mail.example', name: 'Zofia Wójcik' },
        { email: 'ada@mail.example' },
      ],
      cc: [{ email: 'lars.ostergaard@velo.example' }],
      bcc: [{ email: 'audit@velo.example' }],
      reply_to: { email: 'support@velo.example' },
      subject: 'Your rental is ready',
      text: 'Your bike waits.',
      html: '<p>Your bike waits.</p><img src="cid:logo">',
      attachments: [
        {
          filename: 'rental.txt',
          content: Buffer.from('Rental R-1001').toString('base64'),
          type: 'text/plain',
          disposition: 'attachment',
        },
        { filename: 'logo.png', content: 'iVBORw==', disposition: 'inline', content_id: 'logo' },
      ],
      headers: { 'X-Rental-Id': 'R-1001' },
      // Mailtrap keeps one category.
      category: 'rental',
    });
  });

  test('[email-t145] an inbox sends to the sandbox path', async () => {
    const email = await connected(2804);
    await email.send({ to: 'zofia.wojcik@mail.example', subject: 'Hi', text: 'Hello' });
    const request = api.requests().at(-1);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/api/send/2804');
  });

  test('[email-t146] a message without to never reaches Mailtrap; an answer without ids fails', async () => {
    const email = await connected();
    const before = api.requests().length;
    const e = await testTool.rejectionOf(
      email.send({ to: [], bcc: 'audit@velo.example', subject: 'Hi', text: 'Hello' }),
    );
    assert.ok(e instanceof EmailInvalidError);
    assert.equal(e.params['field'], 'to');
    assert.equal(api.requests().length, before);
    api.next.push({ body: { success: true, message_ids: [] } });
    await assert.rejects(
      email.send({ to: 'zofia.wojcik@mail.example', subject: 'Hi', text: 'Hello' }),
      EmailProviderError,
    );
  });

  test('[email-t147] a template goes as template_uuid and template_variables, without a category or a subject', async () => {
    const email = await connected();
    const uuid = '3d1f2c6e-6a0b-4f3e-9d6e-2f7c8b9a0e1d';
    await email.send({
      ...TEMPLATED,
      tags: ['rental'],
      template: { id: uuid, data: { name: 'Zofia' } },
    });
    const body = api.requests().at(-1)?.body as Record<string, unknown>;
    testMatch.like(body, { template_uuid: uuid, template_variables: { name: 'Zofia' } });
    assert.equal(body['category'], undefined);
    assert.equal(body['subject'], undefined);
    const before = api.requests().length;
    const e = await testTool.rejectionOf(email.send({ ...TEMPLATED, subject: 'Welcome' }));
    assert.ok(e instanceof EmailInvalidError);
    assert.equal(e.params['field'], 'subject');
    assert.equal(api.requests().length, before);
  });
});

describe('errors', () => {
  test('[email-t148] the status maps', async () => {
    const email = await connected();
    const cases: [number, EmailErrorClass][] = [
      [400, EmailRejectedError],
      [401, EmailAuthenticationError],
      [403, EmailAuthenticationError],
      [422, EmailRejectedError],
      [429, EmailQuotaError],
      [500, EmailProviderError],
      [503, EmailUnavailableError],
    ];
    for (const [status, cls] of cases) {
      api.next.push({ status, body: { success: false, errors: ['refused'] } });
      const e = await testTool.rejectionOf(email.send(MESSAGE));
      assert.ok(e instanceof cls, `${String(status)}: ${String(e)}`);
    }
  });

  test('[email-t149] a server nothing listens on is unavailable', async () => {
    attachFetch();
    const email = EmailMailtrap.configure({
      apiToken: 't',
      baseUrl: 'http://127.0.0.1:9',
    }).attach();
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
  test('[email-t150] the config and the default addresses', () => {
    assert.equal(EMAIL_MAILTRAP_CONFIG, 'leyyo.email.mailtrap.EmailMailtrapConfig');
    assert.equal(EMAIL_MAILTRAP_BASE_URL, 'https://send.api.mailtrap.io');
    assert.equal(EMAIL_MAILTRAP_SANDBOX_URL, 'https://sandbox.api.mailtrap.io');
    assert.equal(typeof EmailMailtrapConfig, 'function');
  });
});
