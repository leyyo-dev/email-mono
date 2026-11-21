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
  EmailTimeoutError,
  EmailUnavailableError,
  emails,
  type EmailErrorClass,
  type EmailMessage,
} from '@leyyo/email';
import {
  EMAIL_AZURE_CONFIG,
  EMAIL_AZURE_GRAPH_URL,
  EMAIL_AZURE_LOGIN_URL,
  EMAIL_AZURE_MAX_ATTACHMENT_BYTES,
  EMAIL_AZURE_SCOPE,
  EmailAzure,
  EmailAzureConfig,
  type EmailAzureOptions,
} from '@leyyo/email-azure';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { graphErrorOf, sentOf, TENANT_ID, tokenOf } from './azure-api.ts';

const login = useFakeApi(() => tokenOf(login.delivered));
const graph = useFakeApi((request) => sentOf(request, graph.delivered));

afterEach(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
  vi.unstubAllEnvs();
  login.next.length = 0;
  graph.next.length = 0;
});

/** The options of a connection to the fakes, with `extra` over them. */
function optionsOf(extra: Partial<EmailAzureOptions> = {}): EmailAzureOptions {
  return {
    tenantId: TENANT_ID,
    clientId: 'client-1',
    clientSecret: 'secret:1',
    loginUrl: login.url(),
    graphUrl: graph.url(),
    from: 'noreply@velo.example',
    ...extra,
  };
}

/** A Microsoft Graph connection to the fakes, open. */
async function connected(extra: Partial<EmailAzureOptions> = {}): Promise<EmailAzure> {
  attachFetch();
  const email = EmailAzure.configure(optionsOf(extra)).attach();
  await email.connect();
  return email;
}

/** The requests of a fake from `index` on. */
function since<T>(requests: readonly T[], index: number): readonly T[] {
  return requests.slice(index);
}

const MESSAGE: EmailMessage = {
  from: 'Velo Rentals <noreply@velo.example>',
  to: [
    { address: 'zofia.wojcik@MAIL.example', name: 'Zofia Wójcik' },
    '"Lovelace, Ada" <ada@mail.example>',
  ],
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

describe('[3.1] the request', () => {
  test('[3.1.1] takes a token by client credentials at connect and sends with it', async () => {
    const tokensBefore = login.requests().length;
    const sendsBefore = graph.requests().length;
    const email = await connected();
    const [token] = since(login.requests(), tokensBefore);
    assert.equal(token?.method, 'POST');
    assert.equal(token.path, `/${TENANT_ID}/oauth2/v2.0/token`);
    assert.equal(token.headers['content-type'], 'application/x-www-form-urlencoded');
    // client_secret_basic, both parts form encoded (RFC 6749 2.3.1).
    const basic = Buffer.from('client-1:secret%3A1').toString('base64');
    assert.equal(token.headers.authorization, `Basic ${basic}`);
    const form = new URLSearchParams(token.text);
    assert.equal(form.get('grant_type'), 'client_credentials');
    assert.equal(form.get('scope'), EMAIL_AZURE_SCOPE);
    assert.equal(form.get('client_secret'), null);

    const sent = await email.send(MESSAGE);
    const [send] = since(graph.requests(), sendsBefore);
    assert.equal(sent.messageId, `graph-request-${String(graph.delivered)}`);
    testMatch.same(
      [...sent.accepted],
      [
        'zofia.wojcik@mail.example',
        'ada@mail.example',
        'lars.ostergaard@velo.example',
        'audit@velo.example',
      ],
    );
    assert.equal(send?.method, 'POST');
    assert.equal(send.path, '/users/noreply@velo.example/sendMail');
    assert.equal(send.headers.authorization, `Bearer graph-token-${String(login.delivered)}`);
    assert.equal(send.headers['correlation-id'], undefined);
    testMatch.same(send.body, {
      message: {
        subject: 'Your rental is ready',
        // One body: the HTML wins over the text.
        body: { contentType: 'HTML', content: '<p>Your bike waits.</p><img src="cid:logo">' },
        from: { emailAddress: { address: 'noreply@velo.example', name: 'Velo Rentals' } },
        toRecipients: [
          { emailAddress: { address: 'zofia.wojcik@mail.example', name: 'Zofia Wójcik' } },
          { emailAddress: { address: 'ada@mail.example', name: 'Lovelace, Ada' } },
        ],
        ccRecipients: [{ emailAddress: { address: 'lars.ostergaard@velo.example' } }],
        bccRecipients: [{ emailAddress: { address: 'audit@velo.example' } }],
        replyTo: [{ emailAddress: { address: 'support@velo.example' } }],
        internetMessageHeaders: [{ name: 'X-Rental-Id', value: 'R-1001' }],
        attachments: [
          {
            '@odata.type': '#microsoft.graph.fileAttachment',
            name: 'rental.txt',
            contentType: 'text/plain',
            contentBytes: Buffer.from('Rental R-1001').toString('base64'),
          },
          {
            '@odata.type': '#microsoft.graph.fileAttachment',
            name: 'logo.png',
            contentType: 'application/octet-stream',
            contentBytes: 'iVBORw==',
            isInline: true,
            contentId: 'logo',
          },
        ],
        categories: ['rental', 'receipt'],
      },
      saveToSentItems: false,
    });
  });

  test('[3.1.2] one token for every send; the sender is the mailbox of the URL', async () => {
    const tokensBefore = login.requests().length;
    const sendsBefore = graph.requests().length;
    const email = await connected({ saveToSentItems: true });
    await email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hello' });
    await email.send({
      from: 'Velo Billing <billing+eu@velo.example>',
      cc: 'audit@velo.example',
      to: [],
      subject: 'Invoice',
      text: 'Attached',
    });
    await email.ping();
    assert.equal(since(login.requests(), tokensBefore).length, 1);
    const [text, other] = since(graph.requests(), sendsBefore);
    testMatch.like(text?.body, {
      message: { body: { contentType: 'Text', content: 'Hello' } },
      saveToSentItems: true,
    });
    // Another mailbox of the tenant sends its own message; cc only is allowed.
    assert.equal(other?.path, '/users/billing%2Beu@velo.example/sendMail');
    testMatch.like(other.body, {
      message: {
        from: { emailAddress: { address: 'billing+eu@velo.example', name: 'Velo Billing' } },
        toRecipients: [],
        ccRecipients: [{ emailAddress: { address: 'audit@velo.example' } }],
      },
    });
    assert.equal(other.headers.authorization, text?.headers.authorization);
  });

  test('[3.1.3] a header other than X-... or files above the limit never reach Graph', async () => {
    const email = await connected();
    const before = graph.requests().length;
    const message = { to: 'ada@mail.example', subject: 'Hi', text: 'Hello' };
    const header = await testTool.rejectionOf(
      email.send({ ...message, headers: { 'List-Unsubscribe': '<mailto:stop@velo.example>' } }),
    );
    assert.ok(header instanceof EmailInvalidError);
    assert.equal(header.params['field'], 'headers');
    const half = new Uint8Array(EMAIL_AZURE_MAX_ATTACHMENT_BYTES / 2 + 1);
    const large = await testTool.rejectionOf(
      email.send({
        ...message,
        attachments: [
          { filename: 'a.bin', content: half },
          { filename: 'b.bin', content: half },
        ],
      }),
    );
    assert.ok(large instanceof EmailInvalidError);
    assert.equal(large.params['field'], 'attachments');
    assert.equal(graph.requests().length, before);
  });

  test('[3.1.4] a 202 without a request id is a provider error', async () => {
    const email = await connected();
    graph.next.push({ status: 202 });
    await assert.rejects(
      email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hello' }),
      EmailProviderError,
    );
  });
});

describe('[3.2] errors', () => {
  test('[3.2.1] the error codes of Graph first, then the status', async () => {
    const email = await connected();
    const cases: [number, string, EmailErrorClass][] = [
      [403, 'ErrorAccessDenied', EmailAuthenticationError],
      [403, 'Authorization_RequestDenied', EmailAuthenticationError],
      [401, 'InvalidAuthenticationToken', EmailAuthenticationError],
      [404, 'ErrorInvalidUser', EmailAuthenticationError],
      [404, 'MailboxNotEnabledForRESTAPI', EmailAuthenticationError],
      [404, 'ResourceNotFound', EmailAuthenticationError],
      [400, 'ErrorInvalidRecipients', EmailRejectedError],
      [400, 'ErrorMessageSizeExceeded', EmailRejectedError],
      [400, 'ErrorInvalidIdMalformed', EmailRejectedError],
      [429, 'ApplicationThrottled', EmailQuotaError],
      [429, 'Unknown', EmailQuotaError],
      [503, 'ServiceNotAvailable', EmailUnavailableError],
      [503, 'ErrorServerBusy', EmailUnavailableError],
      [502, 'Unknown', EmailUnavailableError],
      [504, 'Unknown', EmailTimeoutError],
      [500, 'generalException', EmailProviderError],
    ];
    for (const [status, code, cls] of cases) {
      graph.next.push(graphErrorOf(status, code));
      const e = await testTool.rejectionOf(email.send(MESSAGE));
      assert.ok(e instanceof cls, `${String(status)} ${code}: ${String(e)}`);
    }
  });

  test('[3.2.2] a token Entra ID refuses stops the connect as an authentication error', async () => {
    attachFetch();
    const refusals = [
      { status: 401, body: { error: 'invalid_client', error_description: 'AADSTS7000215' } },
      { status: 400, body: { error: 'invalid_request', error_description: 'AADSTS90002' } },
    ];
    for (const [index, refusal] of refusals.entries()) {
      login.next.push(refusal);
      const email = EmailAzure.named(`refused-${String(index)}`)
        .configure(optionsOf())
        .attach();
      const e = await testTool.rejectionOf(email.connect());
      assert.ok(e instanceof EmailAuthenticationError, String(e));
      assert.equal(email.isConnected, false);
    }
  });

  test('[3.2.3] a sign-in server nothing listens on, or one that never answers', async () => {
    attachFetch();
    const down = EmailAzure.named('down')
      .configure(optionsOf({ loginUrl: 'http://127.0.0.1:9' }))
      .attach();
    await assert.rejects(down.connect(), EmailUnavailableError);
    login.next.push('hang');
    const slow = EmailAzure.named('slow')
      .configure(optionsOf({ connectTimeoutMs: 200 }))
      .attach();
    await assert.rejects(slow.connect(), EmailTimeoutError);
  });

  test('[3.2.4] a tenant that is no id or domain is a developer error', async () => {
    attachFetch();
    const email = EmailAzure.configure(optionsOf({ tenantId: '../common' })).attach();
    const e = await testTool.rejectionOf(email.connect());
    assert.equal(
      e instanceof DeveloperError ? e.code : undefined,
      'leyyo.email.azure.invalid-tenant',
    );
  });
});

describe('[3.3] package', () => {
  test('[3.3.1] the config and the default addresses', () => {
    assert.equal(EMAIL_AZURE_CONFIG, 'leyyo.email.azure.EmailAzureConfig');
    assert.equal(EMAIL_AZURE_LOGIN_URL, 'https://login.microsoftonline.com/');
    assert.equal(EMAIL_AZURE_GRAPH_URL, 'https://graph.microsoft.com/v1.0/');
    assert.equal(EMAIL_AZURE_SCOPE, 'https://graph.microsoft.com/.default');
    assert.equal(EMAIL_AZURE_MAX_ATTACHMENT_BYTES, 3 * 1024 * 1024);
  });

  test('[3.3.2] the main connection reads EMAIL_AZURE_*', () => {
    vi.stubEnv('EMAIL_AZURE_TENANT_ID', TENANT_ID);
    vi.stubEnv('EMAIL_AZURE_CLIENT_ID', 'client-1');
    vi.stubEnv('EMAIL_AZURE_CLIENT_SECRET', 'secret-1');
    vi.stubEnv('EMAIL_AZURE_FROM', 'noreply@velo.example');
    vi.stubEnv('EMAIL_AZURE_SAVE_TO_SENT_ITEMS', 'true');
    // The recipient of the live test is no option; the config leaves it alone.
    vi.stubEnv('EMAIL_AZURE_TEST_TO', 'ada@mail.example');
    const email = EmailAzure.configure(EMAIL_AZURE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    assert.equal(email.name, 'main');
    testMatch.like(email.$leyyo.options(), {
      tenantId: TENANT_ID,
      clientId: 'client-1',
      clientSecret: 'secret-1',
      from: 'noreply@velo.example',
      saveToSentItems: true,
    });
  });

  test('[3.3.3] the connection fields are sealed; the sender and the limits are not', () => {
    const sealed = registry
      .decoratorsOf(EmailAzureConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    assert.equal(sealed.length, 6);
    testMatch.same(sealed, [
      'clientId',
      'clientSecret',
      'graphUrl',
      'loginUrl',
      'saveToSentItems',
      'tenantId',
    ]);
  });
});
