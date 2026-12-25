import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { simpleParser } from 'mailparser';
import {
  config,
  connections,
  DeveloperError,
  envSource,
  provider,
  registry,
  Sealed,
  testResets,
  BaseError,
} from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { gcpCredentials } from '@leyyo/cloud-gcp';
import {
  EmailAuthenticationError,
  EmailHost,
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
  EMAIL_GMAIL_API_URL,
  EMAIL_GMAIL_CONFIG,
  EMAIL_GMAIL_SCOPE,
  EmailGmail,
  EmailGmailConfig,
  type EmailGmailOptions,
} from '@leyyo/email-gmail';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { gmailErrorOf, KEY_JSON, sentOf } from './gmail-api.ts';
import { useFakeGoogle } from './google-auth.ts';

const google = useFakeGoogle();
const gmail = useFakeApi(() => sentOf(gmail.delivered));

afterEach(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
  vi.unstubAllEnvs();
  google.next.length = 0;
  gmail.next.length = 0;
});

/** The options of a connection to the fakes, with `extra` over them. */
function optionsOf(extra: Partial<EmailGmailOptions> = {}): EmailGmailOptions {
  return {
    credentialsJson: KEY_JSON,
    apiUrl: gmail.url(),
    from: 'noreply@velo.example',
    ...extra,
  };
}

/** A Gmail connection to the fakes, open. */
async function connected(extra: Partial<EmailGmailOptions> = {}): Promise<EmailGmail> {
  attachFetch();
  const email = EmailGmail.configure(optionsOf(extra)).attach();
  await email.connect();
  return email;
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
  tags: ['rental'],
};

describe('the request', () => {
  test('[email-t120] takes a token of @leyyo/cloud-gcp for the mailbox at connect and sends the MIME in raw', async () => {
    const authsBefore = google.auths.length;
    const sendsBefore = gmail.requests().length;
    const email = await connected();
    const [auth] = google.auths.slice(authsBefore);
    testMatch.like(auth, {
      credentialsJson: KEY_JSON,
      subject: 'noreply@velo.example',
      scopes: [EMAIL_GMAIL_SCOPE],
    });

    const sent = await email.send(MESSAGE);
    assert.equal(sent.messageId, `18f0gmail${String(gmail.delivered)}`);
    testMatch.same(
      [...sent.accepted],
      [
        'zofia.wojcik@mail.example',
        'ada@mail.example',
        'lars.ostergaard@velo.example',
        'audit@velo.example',
      ],
    );
    const [send] = gmail.requests().slice(sendsBefore);
    assert.equal(send?.method, 'POST');
    assert.equal(send.path, '/users/noreply@velo.example/messages/send');
    assert.equal(
      send.headers.authorization,
      `Bearer gmail-token-${String(google.delivered)}-noreply@velo.example`,
    );
    assert.equal(send.headers['correlation-id'], undefined);
    const raw = (send.body as { raw: string }).raw;
    assert.doesNotMatch(raw, /[+/=]/);
    const mime = Buffer.from(raw, 'base64url').toString();
    const parsed = await simpleParser(mime);
    assert.equal(parsed.subject, 'Your rental is ready');
    assert.equal(parsed.from?.text, '"Velo Rentals" <noreply@velo.example>');
    // Gmail delivers to Bcc: the header is kept.
    assert.match(mime, /^Bcc: audit@velo\.example$/m);
    assert.match(mime, /^Reply-To: support@velo\.example$/m);
    assert.equal(parsed.headers.get('x-rental-id'), 'R-1001');
    assert.equal(parsed.text?.trim(), 'Your bike waits.');
    testMatch.same(parsed.attachments.map((a) => [a.filename, a.cid ?? null]).sort(), [
      ['logo.png', 'logo'],
      ['rental.txt', null],
    ]);
  });

  test('[email-t121] one token per mailbox, kept; another sender gets its own', async () => {
    const before = google.auths.length;
    const email = await connected();
    await email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hello' });
    await email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Again' });
    await email.ping();
    const sendsBefore = gmail.requests().length;
    await Promise.all([
      email.send({ from: 'billing@velo.example', to: 'ada@mail.example', subject: 'A', text: 'a' }),
      email.send({ from: 'billing@velo.example', to: 'ada@mail.example', subject: 'B', text: 'b' }),
    ]);
    testMatch.same(
      google.auths.slice(before).map((a) => a.subject),
      ['noreply@velo.example', 'billing@velo.example'],
    );
    const [a, b] = gmail.requests().slice(sendsBefore);
    assert.equal(a?.path, '/users/billing@velo.example/messages/send');
    assert.match(String(a.headers.authorization), /-billing@velo\.example$/);
    assert.equal(b?.headers.authorization, a.headers.authorization);
  });

  test('[email-t122] an answer without an id is a provider error', async () => {
    const email = await connected();
    gmail.next.push({ body: {} });
    await assert.rejects(
      email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hello' }),
      EmailProviderError,
    );
  });

  test('[email-t123] without a from, nothing is asked at connect; the sender takes its token', async () => {
    const before = google.auths.length;
    const email = await connected({ from: undefined });
    assert.equal(google.auths.length, before);
    await email.ping();
    await email.send({
      from: 'ops@velo.example',
      to: 'ada@mail.example',
      subject: 'Hi',
      text: 'x',
    });
    assert.equal(google.auths.at(-1)?.subject, 'ops@velo.example');
  });

  test('[email-t255] an eager connection without a from takes a token of the account at start, so a wrong key stops the start', async () => {
    attachFetch();
    config.load({ sources: [testTool.source()] });
    try {
      const before = google.auths.length;
      const email = EmailGmail.named('eager')
        .configure(optionsOf({ from: undefined, eager: true }))
        .attach();
      await new EmailHost().connect();
      assert.equal(email.isConnected, true);
      // One token, for the service account itself: no mailbox is known before the first send.
      assert.equal(google.auths.length, before + 1);
      assert.equal(google.auths.at(-1)?.subject, undefined);
      connections.$testReset();
      emails.$testReset();

      google.next.push({ status: 400, error: 'invalid_grant' });
      const wrong = EmailGmail.named('wrong')
        .configure(optionsOf({ from: undefined, eager: true }))
        .attach();
      const e = await testTool.rejectionOf(new EmailHost().connect());
      assert.ok(e instanceof EmailAuthenticationError, String(e));
      assert.equal(wrong.isConnected, false);
    } finally {
      connections.$testReset();
      await testResets.$testRun();
    }
  });
});

describe('errors', () => {
  test('[email-t124] the reason of Gmail first, then its status, then the HTTP status', async () => {
    const email = await connected();
    const cases: [number, string, string | undefined, EmailErrorClass][] = [
      [400, 'failedPrecondition', 'FAILED_PRECONDITION', EmailRejectedError],
      [400, 'invalidArgument', 'INVALID_ARGUMENT', EmailRejectedError],
      [400, 'badRequest', undefined, EmailRejectedError],
      [401, 'authError', 'UNAUTHENTICATED', EmailAuthenticationError],
      [403, 'insufficientPermissions', 'PERMISSION_DENIED', EmailAuthenticationError],
      [403, 'domainPolicy', undefined, EmailAuthenticationError],
      [403, 'rateLimitExceeded', undefined, EmailQuotaError],
      [403, 'userRateLimitExceeded', undefined, EmailQuotaError],
      [403, 'dailyLimitExceeded', undefined, EmailQuotaError],
      [429, 'rateLimitExceeded', 'RESOURCE_EXHAUSTED', EmailQuotaError],
      [503, 'backendError', 'UNAVAILABLE', EmailUnavailableError],
      [500, 'backendError', undefined, EmailProviderError],
      [504, 'unknown', undefined, EmailTimeoutError],
    ];
    for (const [status, reason, name, cls] of cases) {
      gmail.next.push(gmailErrorOf(status, reason, name));
      const e = await testTool.rejectionOf(email.send(MESSAGE));
      assert.ok(e instanceof cls, `${String(status)} ${reason}: ${String(e)}`);
    }
  });

  test('[email-t125] a token Google refuses is an authentication error, at connect or send', async () => {
    attachFetch();
    google.next.push({ status: 401, error: 'unauthorized_client' });
    const email = EmailGmail.named('refused').configure(optionsOf()).attach();
    const e = await testTool.rejectionOf(email.connect());
    assert.ok(e instanceof EmailAuthenticationError, String(e));
    assert.equal(email.isConnected, false);
    const open = await connected();
    google.next.push({ status: 400, error: 'invalid_grant' });
    const send = await testTool.rejectionOf(
      open.send({ from: 'gone@velo.example', to: 'ada@mail.example', subject: 'Hi', text: 'x' }),
    );
    assert.ok(send instanceof EmailAuthenticationError, String(send));
  });

  test('[email-t126] a token endpoint that cannot be reached, or one that never answers', async () => {
    attachFetch();
    google.next.push('down');
    const down = EmailGmail.named('down').configure(optionsOf()).attach();
    await assert.rejects(down.connect(), EmailUnavailableError);
    google.next.push('hang');
    const slow = EmailGmail.named('slow')
      .configure(optionsOf({ connectTimeoutMs: 200 }))
      .attach();
    await assert.rejects(slow.connect(), EmailTimeoutError);
  });

  test('[email-t127] credentials that are no JSON object are a developer error', async () => {
    attachFetch();
    const email = EmailGmail.configure(optionsOf({ credentialsJson: 'not-a-key' })).attach();
    const e = await testTool.rejectionOf(email.connect());
    assert.equal(
      e instanceof DeveloperError ? e.code : undefined,
      'leyyo.cloud.gcp.invalid-credentials',
    );
  });
});

describe('package', () => {
  test('[email-t128] the config and the default addresses', () => {
    assert.equal(EMAIL_GMAIL_CONFIG, 'leyyo.email.gmail.EmailGmailConfig');
    assert.equal(EMAIL_GMAIL_API_URL, 'https://gmail.googleapis.com/gmail/v1/');
    assert.equal(EMAIL_GMAIL_SCOPE, 'https://www.googleapis.com/auth/gmail.send');
  });

  test('[email-t353] a refused token and the time limit of the call reach the provider of the mailbox', async () => {
    const told: unknown[] = [];
    vi.spyOn(gcpCredentials, 'bearerOf').mockReturnValue(
      Object.assign(
        (...given: unknown[]) => {
          told.push(given);
          return Promise.resolve('mailbox-token');
        },
        { refuse: (token: string) => void told.push(token) },
      ),
    );
    const email = await connected();
    const { tokenProvider } = (
      email.native as unknown as {
        _config: { tokenProvider: (call?: unknown) => Promise<string> };
      }
    )._config;
    told.length = 0;
    assert.equal(await tokenProvider({ timeoutMs: 800 }), 'mailbox-token');
    assert.ok('refuse' in tokenProvider && typeof tokenProvider.refuse === 'function');
    (tokenProvider as unknown as { refuse(token: string): void }).refuse('mailbox-token');
    await testTool.settle(1);
    assert.deepEqual(told, [[{ timeoutMs: 800 }], 'mailbox-token']);
  });

  test('[email-t129] the main connection reads EMAIL_GMAIL_*, the key JSON of @leyyo/cloud-gcp', async () => {
    vi.stubEnv('EMAIL_GMAIL_CREDENTIALS_JSON', KEY_JSON);
    vi.stubEnv('EMAIL_GMAIL_API_URL', gmail.url());
    vi.stubEnv('EMAIL_GMAIL_FROM', 'noreply@velo.example');
    vi.stubEnv('EMAIL_GMAIL_TEST_TO', 'ada@mail.example');
    attachFetch();
    const email = EmailGmail.configure(EMAIL_GMAIL_CONFIG).attach();
    config.load({ sources: [envSource()] });
    assert.equal(email.name, 'main');
    testMatch.like(email.$leyyo.options(), {
      credentialsJson: KEY_JSON,
      from: 'noreply@velo.example',
    });
    await email.connect();
    assert.equal(email.isConnected, true);
  });

  test('[email-t130] the credentials and the addresses are sealed', () => {
    const sealed = registry
      .decoratorsOf(EmailGmailConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    assert.equal(sealed.length, 4);
    testMatch.same(sealed, ['apiUrl', 'credentialsJson', 'impersonateServiceAccount', 'projectId']);
  });
});

describe('a token of Google that does not come', () => {
  test('[email-t341] a token that fails, or outlasts callTimeoutMs, leaves the message unsent', async () => {
    const email = await connected({ callTimeoutMs: 200 });
    for (const [index, answer] of (['down', 'hang'] as const).entries()) {
      google.next.push(answer);
      const error = await testTool.rejectionOf(
        email.send({
          from: `other-${String(index)}@velo.example`,
          to: 'ada@mail.example',
          subject: 'Hi',
          text: 'x',
        }),
      );
      assert.ok(error instanceof BaseError);
      testMatch.like(error.params, { recipients: { unsent: 1, unknown: 0 } });
    }
  });
});
