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
  EmailUnavailableError,
  emails,
  type EmailErrorClass,
  type EmailMessage,
} from '@leyyo/email';
import {
  EMAIL_ALIBABA_BASE_URL,
  EMAIL_ALIBABA_CONFIG,
  EMAIL_ALIBABA_FRANKFURT_BASE_URL,
  EMAIL_ALIBABA_SINGAPORE_BASE_URL,
  EmailAlibaba,
  EmailAlibabaConfig,
  type EmailAlibabaOptions,
} from '@leyyo/email-alibaba';
import { alibabaCloudSigner } from '@leyyo/http-signers';
import { formEncoder } from '../src/form-encoder.ts';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { errorOf, isSigned, KEYS, paramsOf, sentOf } from './alibaba-api.ts';

const api = useFakeApi(() => sentOf(api.delivered));

afterEach(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
  vi.unstubAllEnvs();
  api.next.length = 0;
});

/** A DirectMail connection to the fake, open. */
async function connected(extra: Partial<EmailAlibabaOptions> = {}): Promise<EmailAlibaba> {
  attachFetch();
  const email = EmailAlibaba.configure({
    ...KEYS,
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
  bcc: ['audit@velo.example', 'archive@velo.example'],
  replyTo: 'Velo Support <support@velo.example>',
  subject: 'Your rental is ready',
  text: 'Your bike waits.',
  html: '<p>Your bike waits.</p>',
  headers: { 'X-User-Rental': 'R-1001', 'List-Unsubscribe': '<mailto:stop@velo.example>' },
  tags: ['rental', 'receipt'],
};

/** A message with a template of the provider instead of its own content. */
const TEMPLATED: EmailMessage = {
  from: 'Velo Rentals <noreply@velo.example>',
  to: 'zofia.wojcik@mail.example',
  template: { id: 'welcome', data: { name: 'Zofia', bikes: 2 } },
};

describe('the request', () => {
  test('[email-t40] a SingleSendMail in a form body, signed with ACS3; EnvId is the id', async () => {
    const before = api.requests().length;
    const email = await connected({
      clickTrace: true,
      ipPoolId: 'pool-1',
      unsubscribeLinkType: 'default',
      unsubscribeFilterLevel: 'mailfrom_domain',
    });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await email.send(MESSAGE);
    assert.equal(sent.messageId, `600000${String(api.delivered)}`);
    testMatch.same(
      [...sent.accepted],
      [
        'zofia.wojcik@mail.example',
        'ada@mail.example',
        'audit@velo.example',
        'archive@velo.example',
      ],
    );
    const request = api.requests().at(-1);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/');
    assert.equal(request.headers['content-type'], 'application/x-www-form-urlencoded');
    assert.equal(request.headers['x-acs-action'], 'SingleSendMail');
    assert.equal(request.headers['x-acs-version'], '2015-11-23');
    assert.match(String(request.headers['x-acs-signature-nonce']), /^[0-9a-f]{32}$/);
    assert.match(String(request.headers['x-acs-date']), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    assert.ok(isSigned(request), String(request.headers.authorization));
    const params = paramsOf(request);
    // The common parameters of the RPC signature V2 are gone; V3 puts them in headers.
    for (const name of ['Action', 'Version', 'AccessKeyId', 'Signature', 'SignatureMethod']) {
      assert.equal(params[name], undefined, name);
    }
    testMatch.like(params, {
      AccountName: 'noreply@velo.example',
      AddressType: '1',
      ReplyToAddress: 'false',
      ToAddress: 'zofia.wojcik@mail.example,ada@mail.example',
      BccAddress: 'audit@velo.example,archive@velo.example',
      Subject: 'Your rental is ready',
      HtmlBody: '<p>Your bike waits.</p>',
      TextBody: 'Your bike waits.',
      FromAlias: 'Velo Rentals',
      ReplyAddress: 'support@velo.example',
      ReplyAddressAlias: 'Velo Support',
      TagName: 'rental',
      ClickTrace: '1',
      IpPoolId: 'pool-1',
      UnSubscribeLinkType: 'default',
      UnSubscribeFilterLevel: 'mailfrom_domain',
    });
    testMatch.same(JSON.parse(params['Headers'] ?? ''), MESSAGE.headers);
  });

  test('[email-t41] refuses what SingleSendMail cannot take, before the call', async () => {
    const email = await connected();
    const before = api.requests().length;
    const plain: EmailMessage = { to: 'ada@mail.example', subject: 'Hi', text: 'Hello' };
    const many = Array.from({ length: 101 }, (_v, index) => `user${String(index)}@mail.example`);
    const cases: [string, EmailMessage][] = [
      ['to', { ...plain, to: [], bcc: 'audit@velo.example' }],
      ['to', { ...plain, to: many }],
      ['cc', { ...plain, cc: 'lars.ostergaard@velo.example' }],
      ['bcc', { ...plain, bcc: ['a@velo.example', 'b@velo.example', 'c@velo.example'] }],
      ['attachments', { ...plain, attachments: [{ filename: 'a.txt', content: 'a' }] }],
      ['headers', { ...plain, headers: { 'X-Rental-Id': 'R-1001' } }],
      [
        'headers',
        {
          ...plain,
          headers: Object.fromEntries(
            Array.from({ length: 11 }, (_v, index) => [`X-User-H${String(index)}`, 'x']),
          ),
        },
      ],
      ['from', { ...plain, from: 'Velo Rentals and Repairs <noreply@velo.example>' }],
      ['subject', { ...plain, subject: 'x'.repeat(257) }],
      ['tags', { ...plain, tags: ['kind=receipt'] }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(email.send(message));
      assert.ok(e instanceof EmailInvalidError, `${field}: ${String(e)}`);
      assert.equal(e.params['field'], field);
    }
    assert.equal(api.requests().length, before);
  });

  test('[email-t42] RequestId when there is no EnvId; neither is a provider error', async () => {
    const email = await connected();
    api.next.push({ body: { RequestId: 'REQ-1' } }, { body: {} });
    const sent = await email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hello' });
    assert.equal(sent.messageId, 'REQ-1');
    await assert.rejects(
      email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hello' }),
      EmailProviderError,
    );
  });

  test('[email-t43] a template goes as the Template JSON, its values strings; the subject stands in', async () => {
    const email = await connected();
    await email.send(TEMPLATED);
    const request = api.requests().at(-1);
    assert.ok(request !== undefined && isSigned(request), 'the signature is right');
    const params = paramsOf(request);
    assert.equal(
      params['Template'],
      '{"TemplateId":"welcome","TemplateData":{"name":"Zofia","bikes":"2"}}',
    );
    // Required by DirectMail and ignored with a template.
    assert.equal(params['Subject'], 'welcome');
    assert.equal(params['HtmlBody'], undefined);
    assert.equal(params['TextBody'], undefined);
    const before = api.requests().length;
    const e = await testTool.rejectionOf(
      email.send({ ...TEMPLATED, template: { id: 'welcome', data: { rental: { id: 'R-1001' } } } }),
    );
    assert.ok(e instanceof EmailInvalidError);
    assert.equal(e.params['field'], 'template');
    assert.equal(api.requests().length, before);
  });

  test('[email-t44] the form body is percent-encoded as RFC 3986 says', () => {
    assert.equal(formEncoder.escape("a b*~'é"), 'a%20b%2A~%27%C3%A9');
    assert.equal(
      formEncoder.encode({ Subject: 'Hi & bye', ToAddress: 'a@mail.example,b@mail.example' }),
      'Subject=Hi%20%26%20bye&ToAddress=a%40mail.example%2Cb%40mail.example',
    );
  });
});

describe('errors', () => {
  test("[email-t45] DirectMail's codes first, then the status", async () => {
    const email = await connected();
    const cases: [number, string, EmailErrorClass][] = [
      [404, 'InvalidAccessKeyId.NotFound', EmailAuthenticationError],
      [400, 'SignatureDoesNotMatch', EmailAuthenticationError],
      [403, 'Forbidden.RAM', EmailAuthenticationError],
      [404, 'InvalidMailAddress.NotFound', EmailAuthenticationError],
      [400, 'Throttling.User', EmailQuotaError],
      [400, 'InvalidReceiverName.Malformed', EmailRejectedError],
      [400, 'InvalidToAddress', EmailRejectedError],
      [503, 'ServiceUnavailable', EmailUnavailableError],
      [500, 'InternalError', EmailProviderError],
      [502, 'Unknown', EmailUnavailableError],
    ];
    for (const [status, code, cls] of cases) {
      api.next.push(errorOf(status, code));
      const e = await testTool.rejectionOf(email.send(MESSAGE));
      assert.ok(e instanceof cls, `${String(status)} ${code}: ${String(e)}`);
    }
  });

  test('[email-t46] a server nothing listens on is unavailable', async () => {
    const email = await connected({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(
      email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hello' }),
      EmailUnavailableError,
    );
  });
});

describe('package', () => {
  test('[email-t47] the config and the regional addresses', () => {
    assert.equal(EMAIL_ALIBABA_CONFIG, 'leyyo.email.alibaba.EmailAlibabaConfig');
    assert.equal(EMAIL_ALIBABA_BASE_URL, 'https://dm.aliyuncs.com/');
    assert.equal(EMAIL_ALIBABA_SINGAPORE_BASE_URL, 'https://dm.ap-southeast-1.aliyuncs.com/');
    assert.equal(EMAIL_ALIBABA_FRANKFURT_BASE_URL, 'https://dm.eu-central-1.aliyuncs.com/');
  });

  test('[email-t48] the main connection reads EMAIL_ALIBABA_*', () => {
    vi.stubEnv('EMAIL_ALIBABA_ACCESS_KEY_ID', 'LTAI1');
    vi.stubEnv('EMAIL_ALIBABA_ACCESS_KEY_SECRET', 'secret-1');
    vi.stubEnv('EMAIL_ALIBABA_BASE_URL', EMAIL_ALIBABA_SINGAPORE_BASE_URL);
    vi.stubEnv('EMAIL_ALIBABA_FROM', 'noreply@velo.example');
    vi.stubEnv('EMAIL_ALIBABA_CLICK_TRACE', 'true');
    vi.stubEnv('EMAIL_ALIBABA_TEST_TO', 'ada@mail.example');
    const email = EmailAlibaba.configure(EMAIL_ALIBABA_CONFIG).attach();
    config.load({ sources: [envSource()] });
    assert.equal(email.name, 'main');
    testMatch.like(email.$leyyo.options(), {
      accessKeyId: 'LTAI1',
      accessKeySecret: 'secret-1',
      baseUrl: EMAIL_ALIBABA_SINGAPORE_BASE_URL,
      from: 'noreply@velo.example',
      clickTrace: true,
    });
  });

  test('[email-t49] the keys and the address are sealed', () => {
    const sealed = registry
      .decoratorsOf(EmailAlibabaConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    assert.equal(sealed.length, 3);
    testMatch.same(sealed, ['accessKeyId', 'accessKeySecret', 'baseUrl']);
  });

  test('[email-t50] the signature equals the one of the official Alibaba Cloud SDK', async () => {
    // A fixed vector made with the Alibaba Cloud SDK for Node.js: getAuthorization of
    // @alicloud/openapi-util, which @alicloud/dm20151123 1.11 calls for SingleSendMail (signature
    // V3, a form body), with the headers the SDK signs, at 2023-11-14T22:13:20Z. The driver signs
    // with alibabaCloudSigner of @leyyo/http-signers; the SDK is not needed to run it.
    const body = formEncoder.encode({
      AccountName: 'noreply@velo.example',
      AddressType: '1',
      ReplyToAddress: 'false',
      ToAddress: 'ada@mail.example',
      Subject: 'Hi & bye',
      TextBody: 'Hello \u00e9',
    });
    const signed = await alibabaCloudSigner({
      ...KEYS,
      action: 'SingleSendMail',
      version: '2015-11-23',
      now: () => Date.UTC(2023, 10, 14, 22, 13, 20),
      nonce: () => '0123456789abcdef0123456789abcdef',
    })({
      method: 'POST',
      url: EMAIL_ALIBABA_BASE_URL,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new TextEncoder().encode(body),
      isStreamBody: false,
    });
    assert.equal(
      signed['Authorization'],
      'ACS3-HMAC-SHA256 Credential=LTAIvelo,SignedHeaders=content-type;host;x-acs-action;' +
        'x-acs-content-sha256;x-acs-date;x-acs-signature-nonce;x-acs-version,' +
        'Signature=a6cac5bc8f3df34e6122a2cdbc7bf347f584b1ce802c0f0c77cb115e817708a1',
    );
  });
});
