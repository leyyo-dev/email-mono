import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { simpleParser } from 'mailparser';
import { config, DeveloperError, envSource, provider, registry, Sealed } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  EmailAuthenticationError,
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
  EMAIL_GMAIL_TOKEN_URL,
  EmailGmail,
  EmailGmailConfig,
  type EmailGmailOptions,
} from '@leyyo/email-gmail';
import { attachFetch, useFakeApi } from './fake-api.ts';
import { claimsOf, CLIENT_EMAIL, gmailErrorOf, PRIVATE_KEY, sentOf, tokenOf } from './gmail-api.ts';

const google = useFakeApi((request) => tokenOf(request, google.delivered));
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
    clientEmail: CLIENT_EMAIL,
    privateKey: PRIVATE_KEY,
    tokenUrl: google.url(),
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

describe('[3.1] the request', () => {
  test('[3.1.1] takes a token by a signed JWT at connect and sends the MIME in raw', async () => {
    const tokensBefore = google.requests().length;
    const sendsBefore = gmail.requests().length;
    const email = await connected();
    const [token] = google.requests().slice(tokensBefore);
    assert.equal(token?.method, 'POST');
    assert.equal(token.headers['content-type'], 'application/x-www-form-urlencoded');
    assert.equal(
      new URLSearchParams(token.text).get('grant_type'),
      'urn:ietf:params:oauth:grant-type:jwt-bearer',
    );
    const claims = claimsOf(token);
    testMatch.like(claims, {
      iss: CLIENT_EMAIL,
      sub: 'noreply@velo.example',
      scope: EMAIL_GMAIL_SCOPE,
      aud: google.url(),
    });
    assert.equal(Number(claims?.['exp']) - Number(claims?.['iat']), 3600);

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
    assert.equal(send.headers.authorization, 'Bearer gmail-token-1-noreply@velo.example');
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

  test('[3.1.2] one token per mailbox, kept; another sender gets its own', async () => {
    const before = google.requests().length;
    const email = await connected();
    await email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hello' });
    await email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Again' });
    await email.ping();
    const sendsBefore = gmail.requests().length;
    await Promise.all([
      email.send({ from: 'billing@velo.example', to: 'ada@mail.example', subject: 'A', text: 'a' }),
      email.send({ from: 'billing@velo.example', to: 'ada@mail.example', subject: 'B', text: 'b' }),
    ]);
    const tokens = google.requests().slice(before);
    testMatch.same(
      tokens.map((t) => claimsOf(t)?.['sub']),
      ['noreply@velo.example', 'billing@velo.example'],
    );
    const [a, b] = gmail.requests().slice(sendsBefore);
    assert.equal(a?.path, '/users/billing@velo.example/messages/send');
    assert.match(String(a.headers.authorization), /-billing@velo\.example$/);
    assert.equal(b?.headers.authorization, a.headers.authorization);
  });

  test('[3.1.3] an answer without an id is a provider error', async () => {
    const email = await connected();
    gmail.next.push({ body: {} });
    await assert.rejects(
      email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hello' }),
      EmailProviderError,
    );
  });

  test('[3.1.4] without a from, nothing is asked at connect; the sender takes its token', async () => {
    const before = google.requests().length;
    const email = await connected({ from: undefined });
    assert.equal(google.requests().length, before);
    await email.ping();
    await email.send({
      from: 'ops@velo.example',
      to: 'ada@mail.example',
      subject: 'Hi',
      text: 'x',
    });
    const last = google.requests().at(-1);
    assert.ok(last !== undefined);
    assert.equal(claimsOf(last)?.['sub'], 'ops@velo.example');
  });
});

describe('[3.2] errors', () => {
  test('[3.2.1] the reason of Gmail first, then its status, then the HTTP status', async () => {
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

  test('[3.2.2] a token Google refuses is an authentication error, at connect or send', async () => {
    attachFetch();
    google.next.push({
      status: 401,
      body: { error: 'unauthorized_client', error_description: 'Unauthorized client or scope.' },
    });
    const email = EmailGmail.named('refused').configure(optionsOf()).attach();
    const e = await testTool.rejectionOf(email.connect());
    assert.ok(e instanceof EmailAuthenticationError, String(e));
    assert.equal(email.isConnected, false);
    const open = await connected();
    google.next.push({
      status: 400,
      body: { error: 'invalid_grant', error_description: 'Invalid email or User ID' },
    });
    const send = await testTool.rejectionOf(
      open.send({ from: 'gone@velo.example', to: 'ada@mail.example', subject: 'Hi', text: 'x' }),
    );
    assert.ok(send instanceof EmailAuthenticationError, String(send));
  });

  test('[3.2.3] a token server nothing listens on, or one that never answers', async () => {
    attachFetch();
    const down = EmailGmail.named('down')
      .configure(optionsOf({ tokenUrl: 'http://127.0.0.1:9' }))
      .attach();
    await assert.rejects(down.connect(), EmailUnavailableError);
    google.next.push('hang');
    const slow = EmailGmail.named('slow')
      .configure(optionsOf({ connectTimeoutMs: 200 }))
      .attach();
    await assert.rejects(slow.connect(), EmailTimeoutError);
  });

  test('[3.2.4] a private key that is no PEM key is a developer error', async () => {
    attachFetch();
    const email = EmailGmail.configure(optionsOf({ privateKey: 'not-a-key' })).attach();
    const e = await testTool.rejectionOf(email.connect());
    assert.equal(
      e instanceof DeveloperError ? e.code : undefined,
      'leyyo.email.gmail.invalid-private-key',
    );
  });
});

describe('[3.3] package', () => {
  test('[3.3.1] the config and the default addresses', () => {
    assert.equal(EMAIL_GMAIL_CONFIG, 'leyyo.email.gmail.EmailGmailConfig');
    assert.equal(EMAIL_GMAIL_TOKEN_URL, 'https://oauth2.googleapis.com/token');
    assert.equal(EMAIL_GMAIL_API_URL, 'https://gmail.googleapis.com/gmail/v1/');
    assert.equal(EMAIL_GMAIL_SCOPE, 'https://www.googleapis.com/auth/gmail.send');
  });

  test('[3.3.2] the main connection reads EMAIL_GMAIL_*, the key with escaped line breaks', async () => {
    vi.stubEnv('EMAIL_GMAIL_CLIENT_EMAIL', CLIENT_EMAIL);
    vi.stubEnv('EMAIL_GMAIL_PRIVATE_KEY', PRIVATE_KEY.replace(/\n/g, '\\n'));
    vi.stubEnv('EMAIL_GMAIL_TOKEN_URL', google.url());
    vi.stubEnv('EMAIL_GMAIL_API_URL', gmail.url());
    vi.stubEnv('EMAIL_GMAIL_FROM', 'noreply@velo.example');
    vi.stubEnv('EMAIL_GMAIL_TEST_TO', 'ada@mail.example');
    attachFetch();
    const email = EmailGmail.configure(EMAIL_GMAIL_CONFIG).attach();
    config.load({ sources: [envSource()] });
    assert.equal(email.name, 'main');
    testMatch.like(email.$leyyo.options(), {
      clientEmail: CLIENT_EMAIL,
      from: 'noreply@velo.example',
    });
    await email.connect();
    assert.equal(email.isConnected, true);
  });

  test('[3.3.3] the account, the key and the addresses are sealed', () => {
    const sealed = registry
      .decoratorsOf(EmailGmailConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    assert.equal(sealed.length, 4);
    testMatch.same(sealed, ['apiUrl', 'clientEmail', 'privateKey', 'tokenUrl']);
  });
});
