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
  EMAIL_MAILJET_BASE_URL,
  EMAIL_MAILJET_CONFIG,
  EmailMailjet,
  EmailMailjetConfig,
} from '@leyyo/email-mailjet';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { answerOf, errorOf } from './mailjet-api.ts';

const api = useFakeApi(() => answerOf(1));

afterEach(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Mailjet connection to the fake API, open. */
async function connected(sandboxMode?: boolean): Promise<EmailMailjet> {
  attachFetch();
  const email = EmailMailjet.configure({
    apiKey: 'mj-key',
    secretKey: 'mj-secret',
    baseUrl: api.url(),
    from: 'noreply@velo.example',
    sandboxMode,
  }).attach();
  await email.connect();
  return email;
}

const MESSAGE: EmailMessage = {
  from: 'Velo Rentals <noreply@velo.example>',
  to: [{ address: 'zofia.wojcik@MAIL.example', name: 'Zofia Wójcik' }, 'ada@mail.example'],
  cc: 'lars.ostergaard@velo.example',
  bcc: 'audit@velo.example',
  replyTo: 'Velo Support <support@velo.example>',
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
  test('[email-t138] posts one message with Basic auth and answers the MessageUUID of To', async () => {
    const before = api.requests().length;
    const email = await connected(true);
    const sent = await email.send(MESSAGE);
    // No call at connect.
    assert.equal(api.requests().length, before + 1);
    testMatch.same(sent, {
      messageId: '1ab23cd4-e567-8901-2345-000000000001',
      accepted: [
        'zofia.wojcik@mail.example',
        'ada@mail.example',
        'lars.ostergaard@velo.example',
        'audit@velo.example',
      ],
    });
    const request = api.requests().at(-1);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/v3.1/send');
    assert.equal(
      request.headers.authorization,
      `Basic ${Buffer.from('mj-key:mj-secret').toString('base64')}`,
    );
    assert.equal(request.headers['correlation-id'], undefined);
    testMatch.same(request.body, {
      SandboxMode: true,
      Messages: [
        {
          From: { Email: 'noreply@velo.example', Name: 'Velo Rentals' },
          To: [
            { Email: 'zofia.wojcik@mail.example', Name: 'Zofia Wójcik' },
            { Email: 'ada@mail.example' },
          ],
          Cc: [{ Email: 'lars.ostergaard@velo.example' }],
          Bcc: [{ Email: 'audit@velo.example' }],
          ReplyTo: { Email: 'support@velo.example', Name: 'Velo Support' },
          Subject: 'Your rental is ready',
          TextPart: 'Your bike waits.',
          HTMLPart: '<p>Your bike waits.</p><img src="cid:logo">',
          Attachments: [
            {
              ContentType: 'text/plain',
              Filename: 'rental.txt',
              Base64Content: Buffer.from('Rental R-1001').toString('base64'),
            },
          ],
          InlinedAttachments: [
            {
              ContentType: 'application/octet-stream',
              Filename: 'logo.png',
              Base64Content: 'iVBORw==',
              ContentID: 'logo',
            },
          ],
          Headers: { 'X-Rental-Id': 'R-1001' },
          // Mailjet keeps one campaign.
          CustomCampaign: 'rental',
        },
      ],
    });
  });

  test('[email-t139] no to never reaches Mailjet; a 200 that is no success fails by its status', async () => {
    const email = await connected();
    const before = api.requests().length;
    const e = await testTool.rejectionOf(
      email.send({ to: [], cc: 'audit@velo.example', subject: 'Hi', text: 'Hello' }),
    );
    assert.ok(e instanceof EmailInvalidError);
    assert.equal(e.params['field'], 'to');
    assert.equal(api.requests().length, before);
    const message = { to: 'zofia.wojcik@mail.example', subject: 'Hi', text: 'Hello' };
    api.next.push({ ...errorOf(400, 'send-0003'), status: 200 });
    await assert.rejects(email.send(message), EmailRejectedError);
    api.next.push({ body: { Messages: [] } });
    await assert.rejects(email.send(message), EmailProviderError);
  });

  test('[email-t140] a template goes as a numeric TemplateID with its language and Variables', async () => {
    const email = await connected();
    await email.send({
      ...TEMPLATED,
      subject: 'Welcome',
      template: { id: '4815162', data: { name: 'Zofia' } },
    });
    const body = api.requests().at(-1)?.body as { Messages: Record<string, unknown>[] };
    const [message] = body.Messages;
    testMatch.like(message, {
      Subject: 'Welcome',
      TemplateID: 4815162,
      TemplateLanguage: true,
      Variables: { name: 'Zofia' },
    });
    assert.equal(message?.['TextPart'], undefined);
    const before = api.requests().length;
    const e = await testTool.rejectionOf(email.send(TEMPLATED));
    assert.ok(e instanceof EmailInvalidError);
    assert.equal(e.params['field'], 'template');
    assert.equal(api.requests().length, before);
  });
});

describe('errors', () => {
  test('[email-t141] the status of the message first, then the status of the answer', async () => {
    const email = await connected();
    const cases: [number, unknown, EmailErrorClass][] = [
      [
        401,
        { StatusCode: 401, ErrorMessage: 'API key authentication failure' },
        EmailAuthenticationError,
      ],
      [400, errorOf(401, 'mj-0001').body, EmailAuthenticationError],
      [400, errorOf(400, 'send-0003').body, EmailRejectedError],
      [400, errorOf(429, 'mj-0002').body, EmailQuotaError],
      [403, {}, EmailAuthenticationError],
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

  test('[email-t142] a server nothing listens on is unavailable', async () => {
    attachFetch();
    const email = EmailMailjet.configure({
      apiKey: 'k',
      secretKey: 's',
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
  test('[email-t143] the config and the default address', () => {
    assert.equal(EMAIL_MAILJET_CONFIG, 'leyyo.email.mailjet.EmailMailjetConfig');
    assert.equal(EMAIL_MAILJET_BASE_URL, 'https://api.mailjet.com');
    assert.equal(typeof EmailMailjetConfig, 'function');
  });
});
