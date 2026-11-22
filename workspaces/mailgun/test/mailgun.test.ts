import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { provider } from '@leyyo/core';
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
  EMAIL_MAILGUN_BASE_URL,
  EMAIL_MAILGUN_CONFIG,
  EMAIL_MAILGUN_EU_BASE_URL,
  EmailMailgun,
  EmailMailgunConfig,
} from '@leyyo/email-mailgun';
import type { TestHttpRequest } from '@leyyo/test';
import { attachFetch, useFakeApi } from './fake-api.ts';

const api = useFakeApi(() => ({
  body: { id: '<20261121.1@mg.velo.example>', message: 'Queued. Thank you.' },
}));

afterEach(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  api.next.length = 0;
});

/** A Mailgun connection to the fake API, open. */
async function connected(): Promise<EmailMailgun> {
  attachFetch();
  const email = EmailMailgun.configure({
    apiKey: 'key-test',
    domain: 'mg.velo.example',
    baseUrl: api.url(),
    from: 'noreply@velo.example',
  }).attach();
  await email.connect();
  return email;
}

/** A part of a multipart form: its value, and its file name and type for a file. */
interface FormPart {
  readonly name: string;
  readonly value: string;
  readonly filename?: string;
  readonly type?: string;
}

/** The parts of a multipart form, read back from its text. */
function partsOf(request: TestHttpRequest | undefined): FormPart[] {
  const boundary = /boundary=([^;]+)/.exec(request?.headers['content-type'] ?? '')?.[1];
  assert.ok(boundary !== undefined, 'no multipart boundary');
  return (request?.text ?? '')
    .split(`--${boundary}`)
    .slice(1, -1)
    .map((raw) => {
      const at = raw.indexOf('\r\n\r\n');
      const head = raw.slice(0, at);
      const value = raw.slice(at + 4, -2);
      const name = /name="([^"]*)"/.exec(head)?.[1] ?? '';
      const filename = /filename="([^"]*)"/.exec(head)?.[1];
      const type = /content-type: (\S+)/i.exec(head)?.[1];
      return {
        name,
        value,
        ...(filename === undefined ? {} : { filename }),
        ...(type === undefined ? {} : { type }),
      };
    });
}

/** The values of the parts of a name. */
function valuesOf(parts: readonly FormPart[], name: string): string[] {
  return parts.filter((p) => p.name === name).map((p) => p.value);
}

const MESSAGE: EmailMessage = {
  from: 'Velo Rentals <noreply@velo.example>',
  to: [{ address: 'zofia.wojcik@MAIL.example', name: 'Zofia Wójcik' }, 'ada@mail.example'],
  cc: 'lars.ostergaard@velo.example',
  bcc: 'audit@velo.example',
  replyTo: 'support@velo.example',
  subject: 'Your rental is ready',
  text: 'Your bike waits.',
  html: '<p>Your bike waits.</p><img src="cid:logo">',
  attachments: [
    { filename: 'rental.txt', content: 'Rental R-1001', contentType: 'text/plain' },
    { filename: 'logo.png', content: 'PNG', contentType: 'image/png', contentId: 'logo' },
  ],
  headers: { 'X-Rental-Id': 'R-1001' },
  tags: ['rental', 'receipt'],
};

/** A message with a template of the provider instead of its own content. */
const TEMPLATED: EmailMessage = {
  from: 'Velo Rentals <noreply@velo.example>',
  to: 'zofia.wojcik@mail.example',
  template: { id: 'welcome', data: { name: 'Zofia', bikes: 2 } },
};

describe('the request', () => {
  test('[email-t132] posts a multipart form to the domain with Basic auth and strips the id', async () => {
    const before = api.requests().length;
    const email = await connected();
    const sent = await email.send(MESSAGE);
    // No call at connect: the send is the only request.
    assert.equal(api.requests().length, before + 1);
    testMatch.same(sent, {
      messageId: '20261121.1@mg.velo.example',
      accepted: [
        'zofia.wojcik@mail.example',
        'ada@mail.example',
        'lars.ostergaard@velo.example',
        'audit@velo.example',
      ],
    });
    const request = api.requests().at(-1);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/v3/mg.velo.example/messages');
    assert.equal(
      request.headers.authorization,
      `Basic ${Buffer.from('api:key-test').toString('base64')}`,
    );
    assert.equal(request.headers['correlation-id'], undefined);
    assert.match(request.headers['content-type'] ?? '', /^multipart\/form-data; boundary=/);
    const parts = partsOf(request);
    testMatch.same(valuesOf(parts, 'from'), ['"Velo Rentals" <noreply@velo.example>']);
    testMatch.same(valuesOf(parts, 'to'), [
      '"Zofia Wójcik" <zofia.wojcik@mail.example>',
      'ada@mail.example',
    ]);
    testMatch.same(valuesOf(parts, 'cc'), ['lars.ostergaard@velo.example']);
    testMatch.same(valuesOf(parts, 'bcc'), ['audit@velo.example']);
    testMatch.same(valuesOf(parts, 'subject'), ['Your rental is ready']);
    testMatch.same(valuesOf(parts, 'text'), ['Your bike waits.']);
    testMatch.same(valuesOf(parts, 'html'), ['<p>Your bike waits.</p><img src="cid:logo">']);
    testMatch.same(valuesOf(parts, 'h:Reply-To'), ['support@velo.example']);
    testMatch.same(valuesOf(parts, 'h:X-Rental-Id'), ['R-1001']);
    testMatch.same(valuesOf(parts, 'o:tag'), ['rental', 'receipt']);
    testMatch.same(
      parts.filter((p) => p.filename !== undefined),
      [
        { name: 'attachment', value: 'Rental R-1001', filename: 'rental.txt', type: 'text/plain' },
        // Mailgun refers to an inline file by its name: the content id.
        { name: 'inline', value: 'PNG', filename: 'logo', type: 'image/png' },
      ],
    );
  });

  test('[email-t133] a message without to never reaches Mailgun; an answer without an id fails', async () => {
    const email = await connected();
    const before = api.requests().length;
    const e = await testTool.rejectionOf(
      email.send({ to: [], bcc: 'audit@velo.example', subject: 'Hi', text: 'Hello' }),
    );
    assert.ok(e instanceof EmailInvalidError);
    assert.equal(e.params['field'], 'to');
    assert.equal(api.requests().length, before);
    api.next.push({ body: { message: 'Queued. Thank you.' } });
    await assert.rejects(
      email.send({ to: 'zofia.wojcik@mail.example', subject: 'Hi', text: 'Hello' }),
      EmailProviderError,
    );
  });

  test('[email-t134] a template goes as template and t:variables; the subject overrides its own', async () => {
    const email = await connected();
    await email.send({ ...TEMPLATED, subject: 'Welcome' });
    const parts = partsOf(api.requests().at(-1));
    assert.equal(valuesOf(parts, 'template')[0], 'welcome');
    testMatch.same(valuesOf(parts, 't:variables'), ['{"name":"Zofia","bikes":2}']);
    testMatch.same(valuesOf(parts, 'subject'), ['Welcome']);
    testMatch.same([...valuesOf(parts, 'text'), ...valuesOf(parts, 'html')], []);
    await email.send({ ...TEMPLATED, template: { id: 'welcome' } });
    const bare = partsOf(api.requests().at(-1));
    testMatch.same([...valuesOf(bare, 'subject'), ...valuesOf(bare, 't:variables')], []);
  });
});

describe('errors', () => {
  test('[email-t135] the status maps; 404 is a domain Mailgun does not know', async () => {
    const email = await connected();
    const cases: [number, unknown, EmailErrorClass][] = [
      [401, 'Forbidden', EmailAuthenticationError],
      [403, { message: 'Domain is not allowed to send' }, EmailAuthenticationError],
      [404, { message: 'Domain not found: mg.velo.example' }, EmailAuthenticationError],
      [400, { message: "'to' parameter is missing" }, EmailRejectedError],
      [413, { message: 'Request too large' }, EmailRejectedError],
      [429, { message: 'Too many requests' }, EmailQuotaError],
      [500, { message: 'Internal error' }, EmailProviderError],
      [503, { message: 'Unavailable' }, EmailUnavailableError],
    ];
    for (const [status, body, cls] of cases) {
      api.next.push({ status, body });
      const e = await testTool.rejectionOf(email.send(MESSAGE));
      assert.ok(e instanceof cls, `${String(status)} ${JSON.stringify(body)}: ${String(e)}`);
    }
  });

  test('[email-t136] a server nothing listens on is unavailable', async () => {
    attachFetch();
    const email = EmailMailgun.configure({
      apiKey: 'k',
      domain: 'mg.velo.example',
      baseUrl: 'http://127.0.0.1:9',
    }).attach();
    await email.connect();
    await assert.rejects(
      email.send({
        from: 'noreply@velo.example',
        to: 'zofia.wojcik@mail.example',
        subject: 'Hi',
        text: 'Hello',
      }),
      EmailUnavailableError,
    );
  });
});

describe('package', () => {
  test('[email-t137] the config and the default addresses', () => {
    assert.equal(EMAIL_MAILGUN_CONFIG, 'leyyo.email.mailgun.EmailMailgunConfig');
    assert.equal(EMAIL_MAILGUN_BASE_URL, 'https://api.mailgun.net');
    assert.equal(EMAIL_MAILGUN_EU_BASE_URL, 'https://api.eu.mailgun.net');
    assert.equal(typeof EmailMailgunConfig, 'function');
  });
});
