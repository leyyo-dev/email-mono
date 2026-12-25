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
  EMAIL_AZURE_CONFIG,
  EMAIL_AZURE_GRAPH_URL,
  EMAIL_AZURE_MAX_ATTACHMENT_BYTES,
  EMAIL_AZURE_SCOPE,
  EmailAzure,
  EmailAzureConfig,
  type EmailAzureOptions,
} from '@leyyo/email-azure';
import { azureCredentials } from '@leyyo/cloud-azure';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { graphErrorOf, sentOf, TENANT_ID } from './azure-api.ts';
import { useFakeEntra } from './entra.ts';

const login = useFakeEntra();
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

describe('the request', () => {
  test('[email-t53] takes a token of @leyyo/cloud-azure at connect and sends with it', async () => {
    const tokensBefore = login.delivered;
    const sendsBefore = graph.requests().length;
    const email = await connected();
    assert.equal(login.delivered, tokensBefore + 1);
    testMatch.like(login.options.at(-1), {
      tenantId: TENANT_ID,
      clientId: 'client-1',
      clientSecret: 'secret:1',
    });
    testMatch.same(login.scopes.at(-1), [EMAIL_AZURE_SCOPE]);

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

  test('[email-t54] one token for every send; the sender is the mailbox of the URL', async () => {
    const tokensBefore = login.delivered;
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
    assert.equal(login.delivered - tokensBefore, 1);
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

  test('[email-t55] a header other than X-... or files above the limit never reach Graph', async () => {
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

  test('[email-t56] a 202 without a request id is a provider error', async () => {
    const email = await connected();
    graph.next.push({ status: 202 });
    await assert.rejects(
      email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hello' }),
      EmailProviderError,
    );
  });
});

describe('errors', () => {
  test('[email-t57] the error codes of Graph first, then the status', async () => {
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

  test('[email-t58] a token Entra ID refuses, or no credential at all, stops the connect as an authentication error', async () => {
    attachFetch();
    for (const [index, answer] of (['refuse', 'no-credential'] as const).entries()) {
      login.next.push(answer);
      const email = EmailAzure.named(`refused-${String(index)}`)
        .configure(optionsOf())
        .attach();
      const e = await testTool.rejectionOf(email.connect());
      assert.ok(e instanceof EmailAuthenticationError, String(e));
      assert.equal(email.isConnected, false);
    }
  });

  test('[email-t59] a sign-in server that cannot be reached, or one that never answers', async () => {
    attachFetch();
    login.next.push('down');
    const down = EmailAzure.named('down').configure(optionsOf()).attach();
    await assert.rejects(down.connect(), EmailUnavailableError);
    login.next.push('hang');
    const slow = EmailAzure.named('slow')
      .configure(optionsOf({ connectTimeoutMs: 200 }))
      .attach();
    await assert.rejects(slow.connect(), EmailTimeoutError);
  });

  test('[email-t60] a tenant that is no id or domain is a developer error', async () => {
    attachFetch();
    const email = EmailAzure.configure(optionsOf({ tenantId: '../common' })).attach();
    const e = await testTool.rejectionOf(email.connect());
    assert.equal(
      e instanceof DeveloperError ? e.code : undefined,
      'leyyo.email.azure.invalid-tenant',
    );
  });
});

describe('package', () => {
  test('[email-t61] the config and the default addresses', () => {
    assert.equal(EMAIL_AZURE_CONFIG, 'leyyo.email.azure.EmailAzureConfig');
    assert.equal(EMAIL_AZURE_GRAPH_URL, 'https://graph.microsoft.com/v1.0/');
    assert.equal(EMAIL_AZURE_SCOPE, 'https://graph.microsoft.com/.default');
    assert.equal(EMAIL_AZURE_MAX_ATTACHMENT_BYTES, 3 * 1024 * 1024);
  });

  test('[email-t62] the main connection reads EMAIL_AZURE_*', () => {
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

  test('[email-t63] the connection fields are sealed; the sender and the limits are not', () => {
    const sealed = registry
      .decoratorsOf(EmailAzureConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    assert.equal(sealed.length, 10);
    testMatch.same(sealed, [
      'authorityHost',
      'clientCertificatePassword',
      'clientCertificatePath',
      'clientId',
      'clientSecret',
      'federatedTokenFile',
      'graphUrl',
      'managedIdentityClientId',
      'saveToSentItems',
      'tenantId',
    ]);
  });

  test('[email-t64] the Entra ID fields of @leyyo/cloud-azure: a managed identity, a national cloud', async () => {
    vi.stubEnv('EMAIL_AZURE_MANAGED_IDENTITY_CLIENT_ID', 'mail-identity');
    vi.stubEnv('EMAIL_AZURE_AUTHORITY_HOST', 'https://login.microsoftonline.us');
    vi.stubEnv('EMAIL_AZURE_GRAPH_URL', graph.url());
    attachFetch();
    const email = EmailAzure.configure(EMAIL_AZURE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await email.connect();
    testMatch.like(login.options.at(-1), {
      managedIdentityClientId: 'mail-identity',
      authorityHost: 'https://login.microsoftonline.us',
    });
    assert.equal(login.options.at(-1)?.clientSecret, undefined);
  });
});

describe('an open that finishes after it was aborted', () => {
  test('[email-t327] its client is closed without the token of the connection opened since', async () => {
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
    const email = EmailAzure.configure(optionsOf()).attach();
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
  test('[email-t339] a token that fails, or outlasts callTimeoutMs, leaves the message unsent', async () => {
    let next = (): Promise<string> => Promise.resolve('graph-token');
    vi.spyOn(azureCredentials, 'bearerOf').mockReturnValue(() => next());
    const email = await connected({ callTimeoutMs: 200 });
    const down = new ServiceUnavailableError({ provider: 'azure', op: 'credentials-timeout' });
    for (const answer of [() => Promise.reject(down), () => new Promise<string>(() => undefined)]) {
      next = answer;
      const error = await testTool.rejectionOf(email.send(MESSAGE));
      assert.ok(error instanceof BaseError);
      testMatch.like(error.params, { recipients: { unsent: 4, unknown: 0 } });
    }
  });
});
