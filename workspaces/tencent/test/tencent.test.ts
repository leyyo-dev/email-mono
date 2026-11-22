import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider, registry, Sealed } from '@leyyo/core';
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
  EMAIL_TENCENT_CONFIG,
  EMAIL_TENCENT_ENDPOINT,
  EMAIL_TENCENT_INTL_ENDPOINT,
  EMAIL_TENCENT_MAX_ATTACHMENT_BYTES,
  EmailTencent,
  EmailTencentConfig,
  type EmailTencentOptions,
} from '@leyyo/email-tencent';
import { tencentCloudSigner } from '@leyyo/http-signers';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { errorOf, isSigned, KEYS, sentOf } from './tencent-api.ts';

const api = useFakeApi(() => sentOf(api.delivered));

afterEach(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
  vi.unstubAllEnvs();
  api.next.length = 0;
});

/** A Tencent connection to the fake, open. */
async function connected(extra: Partial<EmailTencentOptions> = {}): Promise<EmailTencent> {
  attachFetch();
  const email = EmailTencent.configure({
    ...KEYS,
    region: 'ap-singapore',
    endpoint: api.url(),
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
  bcc: ['audit@velo.example', 'ada@mail.example'],
  replyTo: 'Velo Support <support@velo.example>',
  subject: 'Your rental is ready',
  text: 'Your bike waits.',
  html: '<p>Your bike waits.</p><img src="cid:logo">',
  attachments: [
    { filename: 'rental.txt', content: 'Rental R-1001', contentType: 'text/plain' },
    { filename: 'logo.png', content: new Uint8Array([137, 80, 78, 71]), contentId: 'logo' },
  ],
  headers: { 'X-Rental-Id': 'R-1001' },
  tags: ['rental'],
};

/** A message with a template of the provider instead of its own content. */
const TEMPLATED: EmailMessage = {
  from: 'Velo Rentals <noreply@velo.example>',
  to: 'zofia.wojcik@mail.example',
  template: { id: 'welcome', data: { name: 'Zofia', bikes: 2 } },
};

describe('the request', () => {
  test('[email-t211] signs SendEmail with TC3 and sends simple base64 content', async () => {
    const before = api.requests().length;
    const email = await connected({ triggerType: 1, unsubscribe: '0' });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await email.send(MESSAGE);
    assert.equal(sent.messageId, `qcloudses-${String(api.delivered)}`);
    const request = api.requests().at(-1);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/');
    assert.equal(request.headers['x-tc-action'], 'SendEmail');
    assert.equal(request.headers['x-tc-version'], '2020-10-02');
    assert.equal(request.headers['x-tc-region'], 'ap-singapore');
    assert.equal(request.headers['content-type'], 'application/json');
    assert.ok(isSigned(request), String(request.headers.authorization));
    testMatch.same(request.body, {
      FromEmailAddress: 'Velo Rentals <noreply@velo.example>',
      Subject: 'Your rental is ready',
      Destination: ['zofia.wojcik@mail.example', 'ada@mail.example'],
      Cc: ['lars.ostergaard@velo.example'],
      // An address of Destination is not sent again in Bcc.
      Bcc: ['audit@velo.example'],
      ReplyToAddresses: 'support@velo.example',
      Simple: {
        Html: Buffer.from('<p>Your bike waits.</p><img src="cid:logo">').toString('base64'),
        Text: Buffer.from('Your bike waits.').toString('base64'),
      },
      Attachments: [
        { FileName: 'rental.txt', Content: Buffer.from('Rental R-1001').toString('base64') },
        { FileName: 'logo.png', Content: 'iVBORw==' },
      ],
      SmtpHeaders: '{"X-Rental-Id":"R-1001"}',
      TriggerType: 1,
      Unsubscribe: '0',
    });
  });

  test('[email-t212] refuses what SendEmail cannot take, before the call', async () => {
    const email = await connected();
    const before = api.requests().length;
    const plain: EmailMessage = { to: 'ada@mail.example', subject: 'Hi', text: 'Hello' };
    const many = (count: number): string[] =>
      Array.from({ length: count }, (_v, index) => `user${String(index)}@mail.example`);
    const cases: [string, EmailMessage][] = [
      ['to', { ...plain, to: many(51) }],
      ['cc', { ...plain, cc: many(21) }],
      ['bcc', { ...plain, bcc: many(21) }],
      ['from', { ...plain, from: { address: 'noreply@velo.example', name: 'Velo: Rentals' } }],
      [
        'attachments',
        {
          ...plain,
          attachments: Array.from({ length: 11 }, (_v, index) => ({
            filename: `f${String(index)}.txt`,
            content: 'x',
          })),
        },
      ],
      [
        'attachments',
        {
          ...plain,
          attachments: [
            {
              filename: 'big.bin',
              content: new Uint8Array(EMAIL_TENCENT_MAX_ATTACHMENT_BYTES + 1),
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

  test('[email-t213] an answer without an id is a provider error', async () => {
    const email = await connected();
    api.next.push({ body: { Response: { RequestId: 'req-x' } } });
    await assert.rejects(
      email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hello' }),
      EmailProviderError,
    );
  });

  test('[email-t214] a template goes as Template with a numeric id and its data as JSON, with the subject', async () => {
    const email = await connected();
    await email.send({
      ...TEMPLATED,
      subject: 'Welcome',
      template: { id: '100091', data: { name: 'Zofia' } },
    });
    const body = api.requests().at(-1)?.body as Record<string, unknown>;
    testMatch.like(body, {
      Subject: 'Welcome',
      Template: { TemplateID: 100091, TemplateData: '{"name":"Zofia"}' },
    });
    assert.equal(body['Simple'], undefined);
    const before = api.requests().length;
    const cases: [string, EmailMessage][] = [
      ['subject', { ...TEMPLATED, template: { id: '100091' } }],
      ['template', { ...TEMPLATED, subject: 'Welcome' }],
      [
        'template',
        {
          ...TEMPLATED,
          subject: 'Welcome',
          template: { id: '100091', data: { note: 'x'.repeat(800) } },
        },
      ],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(email.send(message));
      assert.ok(e instanceof EmailInvalidError, field);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });
});

describe('errors', () => {
  test("[email-t215] Tencent's codes, then their families, then the status", async () => {
    const email = await connected();
    const cases: [string, EmailErrorClass][] = [
      ['AuthFailure.SecretIdNotFound', EmailAuthenticationError],
      ['UnauthorizedOperation', EmailAuthenticationError],
      ['FailedOperation.NotAuthenticatedSender', EmailAuthenticationError],
      ['FailedOperation.WithOutPermission', EmailAuthenticationError],
      ['FailedOperation.NoAttachPermission', EmailAuthenticationError],
      ['FailedOperation.ExceedSendLimit', EmailQuotaError],
      ['FailedOperation.TemporaryBlocked', EmailQuotaError],
      ['FailedOperation.InsufficientQuota', EmailQuotaError],
      ['RequestLimitExceeded', EmailQuotaError],
      ['FailedOperation.EmailAddrInBlacklist', EmailRejectedError],
      ['FailedOperation.InvalidAttachName', EmailRejectedError],
      ['InvalidParameterValue.ReceiverEmailInvalid', EmailRejectedError],
      ['ResourceUnavailable', EmailUnavailableError],
      ['FailedOperation.SendEmailErr', EmailProviderError],
      ['InternalError', EmailProviderError],
    ];
    for (const [code, cls] of cases) {
      api.next.push(errorOf(code));
      const e = await testTool.rejectionOf(email.send(MESSAGE));
      assert.ok(e instanceof cls, `${code}: ${String(e)}`);
    }
    const statuses: [number, EmailErrorClass][] = [
      [502, EmailUnavailableError],
      [504, EmailTimeoutError],
      [500, EmailProviderError],
    ];
    for (const [status, cls] of statuses) {
      api.next.push({ status, body: 'gateway' });
      const e = await testTool.rejectionOf(email.send(MESSAGE));
      assert.ok(e instanceof cls, `${String(status)}: ${String(e)}`);
    }
  });

  test("[email-t216] a server nothing listens on, or the client's own time limit", async () => {
    const down = await connected({ endpoint: 'http://127.0.0.1:9' });
    await assert.rejects(
      down.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hello' }),
      EmailUnavailableError,
    );
    await down.close();
    // The client's limit (0.3 s, callTimeoutMs) ends the call.
    attachFetch();
    const slow = EmailTencent.named('slow')
      .configure({
        ...KEYS,
        region: 'ap-singapore',
        endpoint: api.url(),
        from: 'noreply@velo.example',
        callTimeoutMs: 300,
      })
      .attach();
    await slow.connect();
    api.next.push('hang');
    await assert.rejects(
      slow.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hello' }),
      EmailTimeoutError,
    );
  });
});

describe('package', () => {
  test('[email-t217] the config and the addresses', () => {
    assert.equal(EMAIL_TENCENT_CONFIG, 'leyyo.email.tencent.EmailTencentConfig');
    assert.equal(EMAIL_TENCENT_ENDPOINT, 'https://ses.tencentcloudapi.com');
    assert.equal(EMAIL_TENCENT_INTL_ENDPOINT, 'https://ses.intl.tencentcloudapi.com');
    assert.equal(EMAIL_TENCENT_MAX_ATTACHMENT_BYTES, 4 * 1024 * 1024);
  });

  test('[email-t218] the main connection reads EMAIL_TENCENT_*', () => {
    vi.stubEnv('EMAIL_TENCENT_SECRET_ID', 'AKID1');
    vi.stubEnv('EMAIL_TENCENT_SECRET_KEY', 'secret-1');
    vi.stubEnv('EMAIL_TENCENT_REGION', 'ap-hongkong');
    vi.stubEnv('EMAIL_TENCENT_FROM', 'noreply@velo.example');
    vi.stubEnv('EMAIL_TENCENT_TRIGGER_TYPE', '1');
    vi.stubEnv('EMAIL_TENCENT_TEST_TO', 'ada@mail.example');
    const email = EmailTencent.configure(EMAIL_TENCENT_CONFIG).attach();
    config.load({ sources: [envSource()] });
    assert.equal(email.name, 'main');
    testMatch.like(email.$leyyo.options(), {
      secretId: 'AKID1',
      secretKey: 'secret-1',
      region: 'ap-hongkong',
      from: 'noreply@velo.example',
      triggerType: 1,
    });
  });

  test('[email-t219] the key, the region and the endpoint are sealed', () => {
    const sealed = registry
      .decoratorsOf(EmailTencentConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    assert.equal(sealed.length, 4);
    testMatch.same(sealed, ['endpoint', 'region', 'secretId', 'secretKey']);
  });

  test('[email-t220] the signature equals the one of the official Tencent Cloud SDK', async () => {
    // A fixed vector made with the Tencent Cloud SDK for Node.js
    // (tencentcloud-sdk-nodejs-common 4.1.220, under tencentcloud-sdk-nodejs-ses 4.1.271):
    // Sign.sign3 of a SendEmail request with Tencent's example key, at 1700000000. The driver
    // signs with tencentCloudSigner of @leyyo/http-signers; the SDK is not needed to run it.
    const body =
      '{"FromEmailAddress":"Velo <noreply@velo.example>","Destination":["ada@mail.example"],' +
      '"Subject":"Your rental is ready","Simple":{"Text":"WW91ciBiaWtlIHdhaXRzLg=="}}';
    const signer = tencentCloudSigner({
      secretId: 'AKIDz8krbsJ5yKBZQpn74WFkmLPx3EXAMPLE',
      secretKey: 'Gu5t9xGARNpq86cd98joQYCN3EXAMPLE',
      service: 'ses',
      action: 'SendEmail',
      version: '2020-10-02',
      region: 'ap-singapore',
      now: () => 1_700_000_000_000,
    });
    const signed = await signer({
      method: 'POST',
      url: EMAIL_TENCENT_ENDPOINT,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: new TextEncoder().encode(body),
      isStreamBody: false,
    });
    assert.equal(
      signed['Authorization'],
      'TC3-HMAC-SHA256 Credential=AKIDz8krbsJ5yKBZQpn74WFkmLPx3EXAMPLE/2023-11-14/ses/tc3_request, ' +
        'SignedHeaders=content-type;host, ' +
        'Signature=3704d96cb36d4e5295308666d9ffa7f1f1df586ddd51b047aad9f37689e23515',
    );
  });
});
