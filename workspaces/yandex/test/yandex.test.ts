import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, DeveloperError, envSource, registry, Sealed } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  EmailAuthenticationError,
  EmailInvalidError,
  EmailQuotaError,
  EmailRejectedError,
  emails,
  type EmailErrorClass,
  type EmailMessage,
} from '@leyyo/email';
import { EmailSes } from '@leyyo/email-ses';
import {
  EMAIL_YANDEX_CONFIG,
  EMAIL_YANDEX_ENDPOINT,
  EMAIL_YANDEX_REGION,
  EmailYandex,
  EmailYandexConfig,
} from '@leyyo/email-yandex';
import { useFakeApi } from './fake-api.ts';
import { answerOf, errorOf, FAKE_KEYS } from './yandex-api.ts';

const api = useFakeApi(() => answerOf(1));

afterEach(() => {
  emails.$testReset();
  config.$testReset();
  vi.unstubAllEnvs();
  api.next.length = 0;
});

/** A Postbox connection to the fake API, open. */
async function connected(configurationSetName?: string): Promise<EmailYandex> {
  const email = EmailYandex.configure({
    ...FAKE_KEYS,
    endpoint: api.url(),
    from: 'noreply@velo.example',
    configurationSetName,
  }).attach();
  await email.connect();
  return email;
}

const MESSAGE: EmailMessage = {
  from: 'Velo Rentals <noreply@velo.example>',
  to: [{ address: 'zofia.wojcik@MAIL.example', name: 'Zofia Wójcik' }, 'ada@mail.example'],
  cc: 'lars.ostergaard@velo.example',
  bcc: 'audit@velo.example',
  subject: 'Your rental is ready',
  text: 'Your bike waits.',
  html: '<p>Your bike waits.</p><img src="cid:logo">',
  attachments: [
    {
      filename: 'logo.png',
      content: new Uint8Array([137, 80, 78, 71]),
      contentType: 'image/png',
      contentId: 'logo',
    },
  ],
  headers: { 'X-Rental-Id': 'R-1001' },
  tags: ['rental'],
};

describe('the request', () => {
  test('[email-t222] signs SendEmail for ru-central1 and sends no tags', async () => {
    const email = await connected('receipts');
    assert.ok(email instanceof EmailSes);
    assert.equal(email.tech, 'yandex');
    const sent = await email.send(MESSAGE);
    assert.equal(sent.messageId, 'postbox-1');
    const request = api.requests().at(-1);
    assert.equal(request?.path, '/v2/email/outbound-emails');
    assert.match(
      String(request.headers.authorization),
      /^AWS4-HMAC-SHA256 Credential=YCAJEVELOEXAMPLE\/\d{8}\/ru-central1\/ses\/aws4_request, /,
    );
    testMatch.like(request.body, {
      FromEmailAddress: '"Velo Rentals" <noreply@velo.example>',
      Destination: {
        CcAddresses: ['lars.ostergaard@velo.example'],
        BccAddresses: ['audit@velo.example'],
      },
      Content: {
        Simple: {
          Headers: [{ Name: 'X-Rental-Id', Value: 'R-1001' }],
          Attachments: [{ FileName: 'logo.png', ContentDisposition: 'INLINE', ContentId: 'logo' }],
        },
      },
      ConfigurationSetName: 'receipts',
    });
    const body = request.body as Readonly<Record<string, unknown>>;
    assert.equal(body['EmailTags'], undefined);
    assert.equal(body['ReplyToAddresses'], undefined);
  });

  test('[email-t223] refuses a reply-to, a refused header and an inline file without HTML', async () => {
    const email = await connected();
    const before = api.requests().length;
    const plain = { to: 'ada@mail.example', subject: 'Hi', text: 'Hello' };
    const cases: [string, EmailMessage][] = [
      ['reply-to', { ...plain, replyTo: 'support@velo.example' }],
      ['headers', { ...plain, headers: { 'Return-Path': '<bounce@velo.example>' } }],
      ['headers', { ...plain, headers: { 'Content-Disposition': 'inline' } }],
      [
        'attachments',
        { ...plain, attachments: [{ filename: 'logo.png', content: 'x', contentId: 'logo' }] },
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
  test("[email-t224] Postbox's codes in the body map like SES's names", async () => {
    const email = await connected();
    const cases: [number, string, EmailErrorClass][] = [
      [400, 'MessageRejected', EmailRejectedError],
      [400, 'BadRequestException', EmailRejectedError],
      [400, 'MailFromDomainNotVerifiedException', EmailAuthenticationError],
      [400, 'AccountSuspendedException', EmailAuthenticationError],
      [400, 'SendingPausedException', EmailQuotaError],
      [400, 'LimitExceededException', EmailQuotaError],
      [429, 'TooManyRequestsException', EmailQuotaError],
      [404, 'NotFoundException', EmailAuthenticationError],
    ];
    for (const [status, code, cls] of cases) {
      api.next.push(errorOf(status, code));
      const e = await testTool.rejectionOf(email.send(MESSAGE));
      assert.ok(e instanceof cls, `${String(status)} ${code}: ${String(e)}`);
    }
  });
});

describe('package', () => {
  test("[email-t225] the config and Postbox's defaults", () => {
    assert.equal(EMAIL_YANDEX_CONFIG, 'leyyo.email.yandex.EmailYandexConfig');
    assert.equal(EMAIL_YANDEX_ENDPOINT, 'https://postbox.cloud.yandex.net');
    assert.equal(EMAIL_YANDEX_REGION, 'ru-central1');
    const email = EmailYandex.configure({ ...FAKE_KEYS }).attach();
    testMatch.like(email.$leyyo.options(), {
      endpoint: EMAIL_YANDEX_ENDPOINT,
      region: EMAIL_YANDEX_REGION,
    });
  });

  test('[email-t226] the main connection reads EMAIL_YANDEX_*', () => {
    vi.stubEnv('EMAIL_YANDEX_ACCESS_KEY_ID', 'YCAJE1');
    vi.stubEnv('EMAIL_YANDEX_SECRET_ACCESS_KEY', 'secret-1');
    vi.stubEnv('EMAIL_YANDEX_FROM', 'noreply@velo.example');
    vi.stubEnv('EMAIL_YANDEX_TEST_TO', 'ada@mail.example');
    const email = EmailYandex.configure(EMAIL_YANDEX_CONFIG).attach();
    config.load({ sources: [envSource()] });
    assert.equal(email.name, 'main');
    testMatch.like(email.$leyyo.options(), {
      accessKeyId: 'YCAJE1',
      secretAccessKey: 'secret-1',
      from: 'noreply@velo.example',
      region: EMAIL_YANDEX_REGION,
    });
  });

  test('[email-t227] the keys, the region and the endpoint are sealed', () => {
    const sealed = registry
      .decoratorsOf(EmailYandexConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    assert.equal(sealed.length, 4);
    testMatch.same(sealed, ['accessKeyId', 'endpoint', 'region', 'secretAccessKey']);
  });

  test('[email-t228] a connection without the static key is a developer error', async () => {
    const email = EmailYandex.configure({ endpoint: api.url() }).attach();
    const e = await testTool.rejectionOf(email.connect());
    assert.equal(
      e instanceof DeveloperError ? e.code : undefined,
      'leyyo.email.yandex.missing-key',
    );
  });
});
