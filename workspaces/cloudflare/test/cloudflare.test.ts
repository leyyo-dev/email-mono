import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, DeveloperError, envSource, provider, registry, Sealed } from '@leyyo/core';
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
  EMAIL_CLOUDFLARE_BASE_URL,
  EMAIL_CLOUDFLARE_CONFIG,
  EMAIL_CLOUDFLARE_MAX_ATTACHMENT_BYTES,
  EMAIL_CLOUDFLARE_MAX_RECIPIENTS,
  EmailCloudflare,
  EmailCloudflareConfig,
  type EmailCloudflareOptions,
} from '@leyyo/email-cloudflare';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { ACCOUNT_ID, errorOf, sentOf } from './cloudflare-api.ts';

const api = useFakeApi(() => sentOf(api.delivered));

afterEach(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
  vi.unstubAllEnvs();
  api.next.length = 0;
});

/** A Cloudflare connection to the fake, open. */
async function connected(extra: Partial<EmailCloudflareOptions> = {}): Promise<EmailCloudflare> {
  attachFetch();
  const email = EmailCloudflare.configure({
    apiToken: 'cf-token',
    accountId: ACCOUNT_ID,
    baseUrl: api.url(),
    from: 'noreply@velo.example',
    ...extra,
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
    {
      filename: 'logo.png',
      content: new Uint8Array([137, 80, 78, 71]),
      contentType: 'image/png',
      contentId: 'logo',
    },
  ],
  headers: { 'X-Rental-Id': 'R-1001', 'List-Unsubscribe': '<mailto:stop@velo.example>' },
  tags: ['rental'],
};

describe('the request', () => {
  test('[email-t111] posts the message with the bearer token and answers its Message-ID', async () => {
    const before = api.requests().length;
    const email = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await email.send(MESSAGE);
    assert.equal(sent.messageId, `<cf-${String(api.delivered)}@velo.example>`);
    testMatch.same(
      [...sent.accepted],
      [
        'zofia.wojcik@mail.example',
        'ada@mail.example',
        'lars.ostergaard@velo.example',
        'audit@velo.example',
      ],
    );
    const request = api.requests().at(-1);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, `/accounts/${ACCOUNT_ID}/email/sending/send`);
    assert.equal(request.headers.authorization, 'Bearer cf-token');
    testMatch.same(request.body, {
      from: { address: 'noreply@velo.example', name: 'Velo Rentals' },
      to: [
        { address: 'zofia.wojcik@mail.example', name: 'Zofia Wójcik' },
        { address: 'ada@mail.example' },
      ],
      cc: [{ address: 'lars.ostergaard@velo.example' }],
      bcc: [{ address: 'audit@velo.example' }],
      reply_to: { address: 'support@velo.example', name: 'Velo Support' },
      subject: 'Your rental is ready',
      text: 'Your bike waits.',
      html: '<p>Your bike waits.</p><img src="cid:logo">',
      attachments: [
        {
          filename: 'rental.txt',
          type: 'text/plain',
          content: Buffer.from('Rental R-1001').toString('base64'),
          disposition: 'attachment',
        },
        {
          filename: 'logo.png',
          type: 'image/png',
          content: 'iVBORw==',
          disposition: 'inline',
          content_id: 'logo',
        },
      ],
      headers: { 'X-Rental-Id': 'R-1001', 'List-Unsubscribe': '<mailto:stop@velo.example>' },
    });
  });

  test('[email-t112] a bounced recipient is not accepted; a 200 without success fails by its code', async () => {
    const email = await connected();
    api.next.push(sentOf(9, ['ada@mail.example']));
    const sent = await email.send({
      to: ['zofia.wojcik@mail.example', 'ada@mail.example'],
      subject: 'Hi',
      text: 'x',
    });
    testMatch.same([...sent.accepted], ['zofia.wojcik@mail.example']);
    api.next.push(
      { body: { success: false, errors: [{ code: 10004 }], result: null } },
      { body: { success: true, result: {} } },
    );
    await assert.rejects(
      email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'x' }),
      EmailQuotaError,
    );
    await assert.rejects(
      email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'x' }),
      EmailProviderError,
    );
  });

  test('[email-t113] too many recipients, a header Cloudflare refuses or too many bytes never reach it', async () => {
    const email = await connected();
    const before = api.requests().length;
    const plain: EmailMessage = { to: 'ada@mail.example', subject: 'Hi', text: 'Hello' };
    const many = Array.from(
      { length: EMAIL_CLOUDFLARE_MAX_RECIPIENTS + 1 },
      (_v, index) => `u${String(index)}@mail.example`,
    );
    const cases: [string, EmailMessage][] = [
      ['to', { ...plain, to: many }],
      ['headers', { ...plain, headers: { 'Return-Receipt-To': 'ops@velo.example' } }],
      [
        'attachments',
        {
          ...plain,
          attachments: [
            {
              filename: 'a.bin',
              content: new Uint8Array(EMAIL_CLOUDFLARE_MAX_ATTACHMENT_BYTES + 1),
            },
          ],
        },
      ],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(email.send(message));
      assert.ok(e instanceof EmailInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });
});

describe('errors', () => {
  test("[email-t114] Cloudflare's codes first, then the status", async () => {
    const email = await connected();
    const cases: [number, number, EmailErrorClass][] = [
      [401, 10101, EmailAuthenticationError],
      [403, 10102, EmailAuthenticationError],
      [403, 10105, EmailAuthenticationError],
      [403, 10203, EmailAuthenticationError],
      [404, 10000, EmailAuthenticationError],
      [429, 10004, EmailQuotaError],
      [400, 10001, EmailRejectedError],
      [400, 10200, EmailRejectedError],
      [409, 99999, EmailRejectedError],
      [503, 10100, EmailUnavailableError],
      [500, 10002, EmailProviderError],
    ];
    for (const [status, code, cls] of cases) {
      api.next.push(errorOf(status, code));
      const e = await testTool.rejectionOf(email.send(MESSAGE));
      assert.ok(e instanceof cls, `${String(status)} ${String(code)}: ${String(e)}`);
    }
  });

  test('[email-t115] an account id that could leave the path is a developer error', async () => {
    attachFetch();
    const email = EmailCloudflare.configure({ apiToken: 'x', accountId: '../zones' }).attach();
    const e = await testTool.rejectionOf(email.connect());
    assert.equal(
      e instanceof DeveloperError ? e.code : undefined,
      'leyyo.email.cloudflare.invalid-account',
    );
  });
});

describe('package', () => {
  test('[email-t116] the config and the limits', () => {
    assert.equal(EMAIL_CLOUDFLARE_CONFIG, 'leyyo.email.cloudflare.EmailCloudflareConfig');
    assert.equal(EMAIL_CLOUDFLARE_BASE_URL, 'https://api.cloudflare.com/client/v4/');
    assert.equal(EMAIL_CLOUDFLARE_MAX_RECIPIENTS, 50);
    assert.equal(EMAIL_CLOUDFLARE_MAX_ATTACHMENT_BYTES, 18 * 1024 * 1024);
  });

  test('[email-t117] the main connection reads EMAIL_CLOUDFLARE_*', () => {
    vi.stubEnv('EMAIL_CLOUDFLARE_API_TOKEN', 'token-1');
    vi.stubEnv('EMAIL_CLOUDFLARE_ACCOUNT_ID', ACCOUNT_ID);
    vi.stubEnv('EMAIL_CLOUDFLARE_FROM', 'noreply@velo.example');
    vi.stubEnv('EMAIL_CLOUDFLARE_TEST_TO', 'ada@mail.example');
    const email = EmailCloudflare.configure(EMAIL_CLOUDFLARE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    assert.equal(email.name, 'main');
    testMatch.like(email.$leyyo.options(), {
      apiToken: 'token-1',
      accountId: ACCOUNT_ID,
      from: 'noreply@velo.example',
    });
  });

  test('[email-t118] the token, the account and the address are sealed', () => {
    const sealed = registry
      .decoratorsOf(EmailCloudflareConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    assert.equal(sealed.length, 3);
    testMatch.same(sealed, ['accountId', 'apiToken', 'baseUrl']);
  });
});
