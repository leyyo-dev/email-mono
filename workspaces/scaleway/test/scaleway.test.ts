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
  EMAIL_SCALEWAY_BASE_URL,
  EMAIL_SCALEWAY_CONFIG,
  EMAIL_SCALEWAY_MAX_ATTACHMENT_BYTES,
  EMAIL_SCALEWAY_REGION,
  EmailScaleway,
  EmailScalewayConfig,
  type EmailScalewayOptions,
} from '@leyyo/email-scaleway';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { errorOf, PROJECT_ID, sentOf } from './scaleway-api.ts';

const api = useFakeApi(() => sentOf(api.delivered));

afterEach(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
  vi.unstubAllEnvs();
  api.next.length = 0;
});

/** A Scaleway connection to the fake, open. */
async function connected(extra: Partial<EmailScalewayOptions> = {}): Promise<EmailScaleway> {
  attachFetch();
  const email = EmailScaleway.configure({
    secretKey: 'scw-secret',
    projectId: PROJECT_ID,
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
    { filename: 'logo.png', content: new Uint8Array([137, 80, 78, 71]), contentId: 'logo' },
  ],
  headers: { 'X-Rental-Id': 'R-1001' },
  tags: ['rental'],
};

describe('the request', () => {
  test('[email-t173] posts the email with X-Auth-Token and answers its Message-ID', async () => {
    const before = api.requests().length;
    const email = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await email.send(MESSAGE);
    assert.equal(sent.messageId, `scw-message-${String(api.delivered)}`);
    const request = api.requests().at(-1);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/transactional-email/v1alpha1/regions/fr-par/emails');
    assert.equal(request.headers['x-auth-token'], 'scw-secret');
    assert.equal(request.headers.authorization, undefined);
    testMatch.same(request.body, {
      from: { email: 'noreply@velo.example', name: 'Velo Rentals' },
      to: [
        { email: 'zofia.wojcik@mail.example', name: 'Zofia Wójcik' },
        { email: 'ada@mail.example' },
      ],
      cc: [{ email: 'lars.ostergaard@velo.example' }],
      bcc: [{ email: 'audit@velo.example' }],
      subject: 'Your rental is ready',
      text: 'Your bike waits.',
      html: '<p>Your bike waits.</p><img src="cid:logo">',
      project_id: PROJECT_ID,
      attachments: [
        {
          name: 'rental.txt',
          type: 'text/plain',
          content: Buffer.from('Rental R-1001').toString('base64'),
        },
        { name: 'logo.png', type: 'application/octet-stream', content: 'iVBORw==' },
      ],
      additional_headers: [
        { key: 'X-Rental-Id', value: 'R-1001' },
        { key: 'Reply-To', value: '"Velo Support" <support@velo.example>' },
      ],
    });
  });

  test('[email-t174] files above the limit never reach Scaleway; an answer without an id fails', async () => {
    const email = await connected();
    const before = api.requests().length;
    const e = await testTool.rejectionOf(
      email.send({
        to: 'ada@mail.example',
        subject: 'Hi',
        text: 'x',
        attachments: [
          { filename: 'a.bin', content: new Uint8Array(EMAIL_SCALEWAY_MAX_ATTACHMENT_BYTES + 1) },
        ],
      }),
    );
    assert.ok(e instanceof EmailInvalidError);
    assert.equal(e.params['field'], 'attachments');
    assert.equal(api.requests().length, before);
    api.next.push({ body: { emails: [] } });
    await assert.rejects(
      email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'x' }),
      EmailProviderError,
    );
  });
});

describe('errors', () => {
  test("[email-t175] Scaleway's type first, then the status", async () => {
    const email = await connected();
    const cases: [number, string, EmailErrorClass][] = [
      [401, 'denied_authentication', EmailAuthenticationError],
      [403, 'permissions_denied', EmailAuthenticationError],
      [403, 'quotas_exceeded', EmailQuotaError],
      [400, 'invalid_arguments', EmailRejectedError],
      [409, 'transient_state', EmailUnavailableError],
      [404, 'not_found', EmailAuthenticationError],
      [503, 'unknown', EmailUnavailableError],
      [500, 'unknown', EmailProviderError],
    ];
    for (const [status, type, cls] of cases) {
      api.next.push(errorOf(status, type));
      const e = await testTool.rejectionOf(email.send(MESSAGE));
      assert.ok(e instanceof cls, `${String(status)} ${type}: ${String(e)}`);
    }
  });

  test('[email-t176] a region that is none is a developer error', async () => {
    attachFetch();
    const email = EmailScaleway.configure({
      secretKey: 'x',
      projectId: PROJECT_ID,
      region: '../x',
    }).attach();
    const e = await testTool.rejectionOf(email.connect());
    assert.equal(
      e instanceof DeveloperError ? e.code : undefined,
      'leyyo.email.scaleway.invalid-region',
    );
  });
});

describe('package', () => {
  test('[email-t177] the config and the defaults', () => {
    assert.equal(EMAIL_SCALEWAY_CONFIG, 'leyyo.email.scaleway.EmailScalewayConfig');
    assert.equal(EMAIL_SCALEWAY_BASE_URL, 'https://api.scaleway.com');
    assert.equal(EMAIL_SCALEWAY_REGION, 'fr-par');
  });

  test('[email-t178] the main connection reads EMAIL_SCALEWAY_*', () => {
    vi.stubEnv('EMAIL_SCALEWAY_SECRET_KEY', 'secret-1');
    vi.stubEnv('EMAIL_SCALEWAY_PROJECT_ID', PROJECT_ID);
    vi.stubEnv('EMAIL_SCALEWAY_FROM', 'noreply@velo.example');
    vi.stubEnv('EMAIL_SCALEWAY_TEST_TO', 'ada@mail.example');
    const email = EmailScaleway.configure(EMAIL_SCALEWAY_CONFIG).attach();
    config.load({ sources: [envSource()] });
    assert.equal(email.name, 'main');
    testMatch.like(email.$leyyo.options(), {
      secretKey: 'secret-1',
      projectId: PROJECT_ID,
      from: 'noreply@velo.example',
    });
  });

  test('[email-t179] the key, the project, the region and the address are sealed', () => {
    const sealed = registry
      .decoratorsOf(EmailScalewayConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    assert.equal(sealed.length, 4);
    testMatch.same(sealed, ['baseUrl', 'projectId', 'region', 'secretKey']);
  });
});
