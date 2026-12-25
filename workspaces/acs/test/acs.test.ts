import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import {
  config,
  DeveloperError,
  envSource,
  provider,
  registry,
  Sealed,
  BaseError,
  ServiceUnavailableError,
} from '@leyyo/core';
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
  EMAIL_ACS_API_VERSION,
  EMAIL_ACS_CONFIG,
  EMAIL_ACS_MAX_ATTACHMENT_BYTES,
  EMAIL_ACS_MAX_RECIPIENTS,
  EMAIL_ACS_SCOPE,
  EmailAcs,
  EmailAcsConfig,
  type EmailAcsOptions,
} from '@leyyo/email-acs';
import { azureHmacSigner, parseAzureConnectionString } from '@leyyo/http-signers';
import { azureCredentials } from '@leyyo/cloud-azure';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { acceptedOf, acsErrorOf, connectionStringOf, isSigned, TENANT_ID } from './acs-api.ts';
import { useFakeEntra } from './entra.ts';

const login = useFakeEntra('acs-token');
const api = useFakeApi(() => acceptedOf(api.delivered));

afterEach(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
  vi.unstubAllEnvs();
  login.next.length = 0;
  api.next.length = 0;
});

/** An ACS connection to the fake with the access key, open. */
async function connected(extra: Partial<EmailAcsOptions> = {}): Promise<EmailAcs> {
  attachFetch();
  const email = EmailAcs.configure({
    connectionString: connectionStringOf(api.url()),
    from: 'noreply@velo.example',
    ...extra,
  }).attach();
  await email.connect();
  return email;
}

/** The options of the Entra ID mode against the fakes. */
function entraOf(extra: Partial<EmailAcsOptions> = {}): EmailAcsOptions {
  return {
    endpoint: api.url(),
    tenantId: TENANT_ID,
    clientId: 'client-1',
    clientSecret: 'secret-1',
    from: 'noreply@velo.example',
    ...extra,
  };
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
  headers: { 'X-Rental-Id': 'R-1001' },
  tags: ['rental'],
};

describe('the request', () => {
  test('[email-t24] signs emails:send with the access key and answers the operation id', async () => {
    const before = api.requests().length;
    const email = await connected({ userEngagementTrackingDisabled: true });
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await email.send(MESSAGE);
    assert.equal(
      sent.messageId,
      `8540c0de-899f-5cce-acb5-${String(api.delivered).padStart(12, '0')}`,
    );
    const request = api.requests().at(-1);
    assert.equal(request?.method, 'POST');
    assert.equal(request.url, `/emails:send?api-version=${EMAIL_ACS_API_VERSION}`);
    assert.ok(isSigned(request), String(request.headers.authorization));
    testMatch.same(request.body, {
      senderAddress: 'noreply@velo.example',
      content: {
        subject: 'Your rental is ready',
        plainText: 'Your bike waits.',
        html: '<p>Your bike waits.</p><img src="cid:logo">',
      },
      recipients: {
        to: [
          { address: 'zofia.wojcik@mail.example', displayName: 'Zofia Wójcik' },
          { address: 'ada@mail.example' },
        ],
        cc: [{ address: 'lars.ostergaard@velo.example' }],
        bcc: [{ address: 'audit@velo.example' }],
      },
      replyTo: [{ address: 'support@velo.example', displayName: 'Velo Support' }],
      attachments: [
        {
          name: 'rental.txt',
          contentType: 'text/plain',
          contentInBase64: Buffer.from('Rental R-1001').toString('base64'),
        },
        {
          name: 'logo.png',
          contentType: 'image/png',
          contentInBase64: 'iVBORw==',
          contentId: 'logo',
        },
      ],
      headers: { 'X-Rental-Id': 'R-1001' },
      userEngagementTrackingDisabled: true,
    });
  });

  test('[email-t25] with Entra ID: a token of @leyyo/cloud-azure at connect, sent as a bearer token', async () => {
    attachFetch();
    const tokensBefore = login.delivered;
    const email = EmailAcs.configure(entraOf()).attach();
    await email.connect();
    testMatch.like(login.options.at(-1), { tenantId: TENANT_ID, clientId: 'client-1' });
    testMatch.same(login.scopes.at(-1), [EMAIL_ACS_SCOPE]);
    await email.send({
      to: 'ada@mail.example',
      subject: 'Hi',
      text: 'Hello',
      cc: 'lars.ostergaard@velo.example',
      bcc: [],
    });
    await email.send({ to: [], bcc: 'audit@velo.example', subject: 'Hi', html: '<p>Hello</p>' });
    await email.ping();
    assert.equal(login.delivered, tokensBefore + 1);
    const [text, bccOnly] = api.requests().slice(-2);
    assert.equal(text?.headers.authorization, `Bearer acs-token-${String(login.delivered)}`);
    testMatch.like(bccOnly?.body, {
      recipients: { to: [], bcc: [{ address: 'audit@velo.example' }] },
    });
  });

  test('[email-t26] more than 50 recipients or 7.5 MB of files never reach ACS', async () => {
    const email = await connected();
    const before = api.requests().length;
    const many = Array.from(
      { length: EMAIL_ACS_MAX_RECIPIENTS + 1 },
      (_v, index) => `u${String(index)}@mail.example`,
    );
    const recipients = await testTool.rejectionOf(
      email.send({ to: many, subject: 'Hi', text: 'x' }),
    );
    assert.ok(recipients instanceof EmailInvalidError);
    assert.equal(recipients.params['field'], 'to');
    const large = await testTool.rejectionOf(
      email.send({
        to: 'ada@mail.example',
        subject: 'Hi',
        text: 'x',
        attachments: [
          { filename: 'a.bin', content: new Uint8Array(EMAIL_ACS_MAX_ATTACHMENT_BYTES + 1) },
        ],
      }),
    );
    assert.ok(large instanceof EmailInvalidError);
    assert.equal(large.params['field'], 'attachments');
    assert.equal(api.requests().length, before);
  });

  test('[email-t27] the id from Operation-Location without a body; neither is a provider error', async () => {
    const email = await connected();
    api.next.push(
      {
        status: 202,
        headers: {
          'operation-location': `${api.url()}/emails/operations/op-7?api-version=2025-09-01`,
        },
      },
      { status: 202 },
    );
    const sent = await email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hello' });
    assert.equal(sent.messageId, 'op-7');
    await assert.rejects(
      email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hello' }),
      EmailProviderError,
    );
  });

  test('[email-t283] a send is one request: the operation of Operation-Location is never polled', async () => {
    const email = await connected();
    const before = api.requests().length;
    api.next.push({
      status: 202,
      headers: {
        'operation-location': `${api.url()}/emails/operations/op-9?api-version=2025-09-01`,
        'retry-after': '1',
      },
      body: { id: 'op-9', status: 'Running' },
    });
    const sent = await email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hello' });
    assert.equal(sent.messageId, 'op-9');
    await testTool.settle(50);
    const after = api.requests().slice(before);
    testMatch.same(
      after.map((r) => r.method),
      ['POST'],
    );
    assert.equal(after.filter((r) => r.path.includes('/operations/')).length, 0);
  });
});

describe('errors', () => {
  test("[email-t28] ACS's codes first, then the status", async () => {
    const email = await connected();
    const cases: [number, string, EmailErrorClass][] = [
      [401, 'Denied', EmailAuthenticationError],
      [403, 'Forbidden', EmailAuthenticationError],
      [400, 'DomainNotLinked', EmailAuthenticationError],
      [429, 'TooManyRequests', EmailQuotaError],
      [400, 'BadRequest', EmailRejectedError],
      [413, 'RequestEntityTooLarge', EmailRejectedError],
      [503, 'ServiceUnavailable', EmailUnavailableError],
      [500, 'InternalServerError', EmailProviderError],
      [504, 'GatewayTimeout', EmailTimeoutError],
    ];
    for (const [status, code, cls] of cases) {
      api.next.push(acsErrorOf(status, code));
      const e = await testTool.rejectionOf(email.send(MESSAGE));
      assert.ok(e instanceof cls, `${String(status)} ${code}: ${String(e)}`);
    }
  });

  test('[email-t29] a server nothing listens on, a send that runs out of time', async () => {
    attachFetch();
    const down = EmailAcs.named('down')
      .configure({
        connectionString: connectionStringOf('http://127.0.0.1:9'),
        from: 'noreply@velo.example',
      })
      .attach();
    await down.connect();
    await assert.rejects(
      down.send({ to: 'ada@mail.example', subject: 'Hi', text: 'x' }),
      EmailUnavailableError,
    );
    const slow = await connected({ callTimeoutMs: 300 });
    api.next.push('hang');
    await assert.rejects(
      slow.send({ to: 'ada@mail.example', subject: 'Hi', text: 'x' }),
      EmailTimeoutError,
    );
  });

  test('[email-t30] Entra ID refusing the client stops the connect', async () => {
    attachFetch();
    login.next.push('refuse');
    const email = EmailAcs.named('refused').configure(entraOf()).attach();
    const e = await testTool.rejectionOf(email.connect());
    assert.ok(e instanceof EmailAuthenticationError, String(e));
  });

  test('[email-t31] no connection string nor endpoint, or a tenant that is no id, is a developer error', async () => {
    attachFetch();
    const none = EmailAcs.named('none').configure({ from: 'noreply@velo.example' }).attach();
    const missing = await testTool.rejectionOf(none.connect());
    assert.equal(
      missing instanceof DeveloperError ? missing.code : undefined,
      'leyyo.email.acs.missing-credentials',
    );
    const wrong = EmailAcs.named('wrong')
      .configure(entraOf({ tenantId: '../common' }))
      .attach();
    const tenant = await testTool.rejectionOf(wrong.connect());
    assert.equal(
      tenant instanceof DeveloperError ? tenant.code : undefined,
      'leyyo.email.acs.invalid-tenant',
    );
  });
});

describe('package', () => {
  test('[email-t32] the config and the defaults', () => {
    assert.equal(EMAIL_ACS_CONFIG, 'leyyo.email.acs.EmailAcsConfig');
    assert.equal(EMAIL_ACS_API_VERSION, '2025-09-01');
    assert.equal(EMAIL_ACS_SCOPE, 'https://communication.azure.com/.default');
    assert.equal(EMAIL_ACS_MAX_RECIPIENTS, 50);
    assert.equal(EMAIL_ACS_MAX_ATTACHMENT_BYTES, 7.5 * 1024 * 1024);
  });

  test('[email-t33] the main connection reads EMAIL_ACS_*', () => {
    vi.stubEnv(
      'EMAIL_ACS_CONNECTION_STRING',
      connectionStringOf('https://velo.communication.azure.example'),
    );
    vi.stubEnv('EMAIL_ACS_FROM', 'noreply@velo.example');
    vi.stubEnv('EMAIL_ACS_USER_ENGAGEMENT_TRACKING_DISABLED', 'true');
    vi.stubEnv('EMAIL_ACS_TEST_TO', 'ada@mail.example');
    const email = EmailAcs.configure(EMAIL_ACS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    assert.equal(email.name, 'main');
    testMatch.like(email.$leyyo.options(), {
      from: 'noreply@velo.example',
      userEngagementTrackingDisabled: true,
    });
  });

  test('[email-t34] the credentials, the addresses and the version are sealed', () => {
    const sealed = registry
      .decoratorsOf(EmailAcsConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    assert.equal(sealed.length, 11);
    testMatch.same(sealed, [
      'apiVersion',
      'authorityHost',
      'clientCertificatePassword',
      'clientCertificatePath',
      'clientId',
      'clientSecret',
      'connectionString',
      'endpoint',
      'federatedTokenFile',
      'managedIdentityClientId',
      'tenantId',
    ]);
  });

  test('[email-t35] the signature equals the one of the official Azure SDK', async () => {
    // A fixed vector made with the access-key policy of the Azure SDK for JavaScript
    // (createCommunicationAccessKeyCredentialPolicy of @azure/communication-common 2.5.0, with
    // @azure/core-rest-pipeline 1.25.1) for a POST of emails:send at 2023-11-14T22:13:20Z. The
    // driver signs with azureHmacSigner of @leyyo/http-signers; the SDK is not needed to run it.
    const accessKey = Buffer.from('velo-access-key-of-the-tests').toString('base64');
    const parsed = parseAzureConnectionString(
      `endpoint=https://velo.communication.azure.com/;accesskey=${accessKey}`,
    );
    const body =
      '{"senderAddress":"noreply@velo.example","content":{"subject":"Hi","plainText":"Hello"},' +
      '"recipients":{"to":[{"address":"ada@mail.example"}]}}';
    const signed = await azureHmacSigner({
      accessKey: parsed.accessKey,
      now: () => Date.UTC(2023, 10, 14, 22, 13, 20),
    })({
      method: 'POST',
      url: `${parsed.endpoint}emails:send?api-version=2025-09-01`,
      headers: { 'Content-Type': 'application/json' },
      body: new TextEncoder().encode(body),
      isStreamBody: false,
    });
    assert.deepEqual(signed, {
      'x-ms-date': 'Tue, 14 Nov 2023 22:13:20 GMT',
      'x-ms-content-sha256': 'PX6IS09gvYNVc8w8MqphSaG6eAKi10xU6khVT2EyQh0=',
      Authorization:
        'HMAC-SHA256 SignedHeaders=x-ms-date;host;x-ms-content-sha256' +
        '&Signature=bcRpqhxiT+LhQ2QrQd2Q0Y6ILUkaWWKly565qqVBRQU=',
    });
  });

  test('[email-t36] plain http to another host is refused at attach by the transport policy', () => {
    attachFetch();
    assert.equal(
      testTool.codeOf(() =>
        EmailAcs.named('insecure')
          .configure({
            connectionString: connectionStringOf('http://velo.communication.azure.example'),
            from: 'noreply@velo.example',
          })
          .attach(),
      ),
      'leyyo.core.transport.refused',
    );
  });

  test('[email-t37] a connection string with Entra ID options is a developer error', async () => {
    attachFetch();
    const both = EmailAcs.named('both')
      .configure({
        connectionString: connectionStringOf(api.url()),
        managedIdentityClientId: 'mail-identity',
      })
      .attach();
    const e = await testTool.rejectionOf(both.connect());
    assert.equal(
      e instanceof DeveloperError ? e.code : undefined,
      'leyyo.email.acs.repeated-credential',
    );
  });

  test('[email-t38] without an app secret the Entra ID options of @leyyo/cloud-azure go to the credential', async () => {
    attachFetch();
    vi.stubEnv('EMAIL_ACS_ENDPOINT', api.url());
    vi.stubEnv('EMAIL_ACS_MANAGED_IDENTITY_CLIENT_ID', 'mail-identity');
    const email = EmailAcs.configure(EMAIL_ACS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await email.connect();
    assert.equal(email.isConnected, true);
    testMatch.like(login.options.at(-1), { managedIdentityClientId: 'mail-identity' });
  });
});

describe('an open that finishes after it was aborted', () => {
  test('[email-t328] its client is closed without the token of the connection opened since', async () => {
    attachFetch();
    const gate = Promise.withResolvers<string>();
    const asked: { late: number; current: number } = { late: 0, current: 0 };
    vi.spyOn(azureCredentials, 'bearerOf')
      .mockReturnValueOnce(() => {
        asked.late++;
        return gate.promise;
      })
      .mockReturnValueOnce(() => {
        asked.current++;
        return Promise.resolve('current');
      });
    const email = EmailAcs.configure(entraOf()).attach();
    const abort = new AbortController();
    const opening = testTool.rejectionOf(email.connect(abort.signal));
    await testTool.until(() => asked.late === 1);
    abort.abort();
    await opening;
    await email.connect();
    gate.resolve('late');
    await new Promise((resolve) => setImmediate(resolve));
    const before = asked.current;
    await email.ping();
    assert.deepEqual([asked.late, asked.current], [1, before + 1]);
  });
});

describe('an Entra ID token that does not come', () => {
  test('[email-t340] a token that fails, or outlasts callTimeoutMs, leaves the message unsent', async () => {
    attachFetch();
    let next = (): Promise<string> => Promise.resolve('acs-token');
    vi.spyOn(azureCredentials, 'bearerOf').mockReturnValue(() => next());
    const email = EmailAcs.configure({
      endpoint: 'http://127.0.0.1:9',
      tenantId: TENANT_ID,
      clientId: 'client-1',
      clientSecret: 'secret:1',
      from: 'noreply@velo.example',
      callTimeoutMs: 200,
    }).attach();
    await email.connect();
    const down = new ServiceUnavailableError({ provider: 'azure', op: 'credentials-timeout' });
    for (const answer of [() => Promise.reject(down), () => new Promise<string>(() => undefined)]) {
      next = answer;
      const error = await testTool.rejectionOf(
        email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'x' }),
      );
      assert.ok(error instanceof BaseError);
      testMatch.like(error.params, { recipients: { unsent: 1, unknown: 0 } });
    }
  });
});
