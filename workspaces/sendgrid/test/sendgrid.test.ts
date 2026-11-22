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
  EmailTimeoutError,
  EmailUnavailableError,
  emails,
  type EmailErrorClass,
  type EmailMessage,
} from '@leyyo/email';
import {
  EMAIL_SENDGRID_BASE_URL,
  EMAIL_SENDGRID_CONFIG,
  EmailSendgrid,
  EmailSendgridConfig,
} from '@leyyo/email-sendgrid';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { answerOf } from './sendgrid-api.ts';

const api = useFakeApi((request) => answerOf(request, 1));

afterEach(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A SendGrid connection to the fake API, open. */
async function connected(): Promise<EmailSendgrid> {
  attachFetch();
  const email = EmailSendgrid.configure({
    apiKey: 'SG.test_key',
    baseUrl: api.url(),
    from: 'noreply@velo.example',
  }).attach();
  await email.connect();
  return email;
}

const MESSAGE: EmailMessage = {
  from: 'Velo Rentals <noreply@velo.example>',
  to: { address: 'zofia.wojcik@MAIL.example', name: 'Zofia Wójcik' },
  cc: ['lars.ostergaard@velo.example', 'Zofia.Wojcik@mail.example'],
  bcc: 'audit@velo.example',
  replyTo: 'Support <support@velo.example>',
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
  test('[email-t180] checks the key at connect, posts the message and answers X-Message-Id', async () => {
    const email = await connected();
    const sent = await email.send(MESSAGE);
    assert.equal(sent.messageId, 'sg-1');
    const [scopes, send] = api.requests();
    testMatch.like(scopes, { method: 'GET', path: '/v3/scopes' });
    assert.equal(send?.method, 'POST');
    assert.equal(send.path, '/v3/mail/send');
    assert.equal(send.headers.authorization, 'Bearer SG.test_key');
    assert.equal(send.headers['correlation-id'], undefined);
    testMatch.same(send.body, {
      personalizations: [
        {
          to: [{ email: 'zofia.wojcik@mail.example', name: 'Zofia Wójcik' }],
          // The address already in `to` is left out: SendGrid refuses an address twice.
          cc: [{ email: 'lars.ostergaard@velo.example' }],
          bcc: [{ email: 'audit@velo.example' }],
        },
      ],
      from: { email: 'noreply@velo.example', name: 'Velo Rentals' },
      reply_to: { email: 'support@velo.example', name: 'Support' },
      subject: 'Your rental is ready',
      content: [
        { type: 'text/plain', value: 'Your bike waits.' },
        { type: 'text/html', value: '<p>Your bike waits.</p><img src="cid:logo">' },
      ],
      attachments: [
        {
          content: Buffer.from('Rental R-1001').toString('base64'),
          filename: 'rental.txt',
          type: 'text/plain',
          disposition: 'attachment',
        },
        { content: 'iVBORw==', filename: 'logo.png', disposition: 'inline', content_id: 'logo' },
      ],
      headers: { 'X-Rental-Id': 'R-1001' },
      categories: ['rental', 'receipt'],
    });
  });

  test('[email-t181] ping reads the scopes; a key without mail.send stops the connect', async () => {
    const email = await connected();
    await email.ping();
    testMatch.like(api.requests().at(-1), { method: 'GET', path: '/v3/scopes' });
    api.next.push({ body: { scopes: ['scopes.read'] } });
    const other = EmailSendgrid.named('other')
      .configure({ apiKey: 'SG.read', baseUrl: api.url() })
      .attach();
    await assert.rejects(other.connect(), EmailAuthenticationError);
    api.next.push({ status: 401, body: { errors: [{ message: 'bad key' }] } });
    const wrong = EmailSendgrid.named('wrong')
      .configure({ apiKey: 'SG.wrong', baseUrl: api.url() })
      .attach();
    await assert.rejects(wrong.connect(), EmailAuthenticationError);
  });

  test('[email-t182] a message without to never reaches SendGrid; an answer without an id fails', async () => {
    const email = await connected();
    const e = await testTool.rejectionOf(
      email.send({ to: [], cc: 'audit@velo.example', subject: 'Hi', text: 'Hello' }),
    );
    assert.ok(e instanceof EmailInvalidError);
    assert.equal(e.params['field'], 'to');
    api.next.push({ status: 202 });
    await assert.rejects(
      email.send({ to: 'zofia.wojcik@mail.example', subject: 'Hi', text: 'Hello' }),
      EmailProviderError,
    );
  });

  test('[email-t183] a dynamic template goes as template_id and dynamic_template_data, no content', async () => {
    const email = await connected();
    await email.send({
      ...TEMPLATED,
      subject: 'Welcome',
      template: { id: 'd-8f1c', data: { name: 'Zofia' } },
    });
    const body = api.requests().at(-1)?.body as Record<string, unknown>;
    testMatch.like(body, {
      template_id: 'd-8f1c',
      subject: 'Welcome',
      personalizations: [{ dynamic_template_data: { name: 'Zofia' } }],
    });
    assert.equal(body['content'], undefined);
  });
});

describe('errors', () => {
  test('[email-t184] the status tells the class', async () => {
    const email = await connected();
    const cases: [number, EmailErrorClass][] = [
      [400, EmailRejectedError],
      [401, EmailAuthenticationError],
      [403, EmailAuthenticationError],
      [413, EmailRejectedError],
      [429, EmailQuotaError],
      [500, EmailProviderError],
      [503, EmailUnavailableError],
      [504, EmailTimeoutError],
    ];
    for (const [status, cls] of cases) {
      api.next.push({ status, body: { errors: [{ message: 'x' }] } });
      const e = await testTool.rejectionOf(email.send(MESSAGE));
      assert.ok(e instanceof cls, `${String(status)}: ${String(e)}`);
    }
  });

  test('[email-t185] a server nothing listens on stops the connect as unavailable', async () => {
    attachFetch();
    const email = EmailSendgrid.configure({ apiKey: 'k', baseUrl: 'http://127.0.0.1:9' }).attach();
    await assert.rejects(email.connect(), EmailUnavailableError);
  });
});

describe('package', () => {
  test('[email-t186] the config and the default address', () => {
    assert.equal(EMAIL_SENDGRID_CONFIG, 'leyyo.email.sendgrid.EmailSendgridConfig');
    assert.equal(EMAIL_SENDGRID_BASE_URL, 'https://api.sendgrid.com');
    assert.equal(typeof EmailSendgridConfig, 'function');
  });
});
