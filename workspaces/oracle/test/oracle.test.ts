import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { simpleParser } from 'mailparser';
import { config, envSource, registry, Sealed } from '@leyyo/core';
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
  EMAIL_ORACLE_CONFIG,
  EmailOracle,
  EmailOracleConfig,
  type EmailOracleOptions,
} from '@leyyo/email-oracle';
import { useFakeApi } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './oracle-api.ts';

const api = useFakeApi(() => sentOf(api.delivered));

afterEach(() => {
  emails.$testReset();
  config.$testReset();
  vi.unstubAllEnvs();
  api.next.length = 0;
});

/** An OCI connection to the fake, open. */
async function connected(extra: Partial<EmailOracleOptions> = {}): Promise<EmailOracle> {
  const email = EmailOracle.configure({
    ...KEYS,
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
  test('[email-t152] signs SubmitRawEmail and sends the MIME, the envelope apart', async () => {
    const before = api.requests().length;
    const email = await connected();
    // No call at connect.
    assert.equal(api.requests().length, before);
    const sent = await email.send(MESSAGE);
    assert.equal(sent.messageId, `envelope-${String(api.delivered)}`);
    const request = api.requests().at(-1);
    assert.equal(request?.method, 'POST');
    assert.equal(request.path, '/20220926/actions/submitRawEmail');
    assert.equal(request.headers['content-type'], 'message/rfc822');
    assert.equal(request.headers['compartment-id'], KEYS.compartmentId);
    assert.equal(request.headers['sender'], 'noreply@velo.example');
    assert.equal(
      request.headers['recipients'],
      'zofia.wojcik@mail.example,ada@mail.example,lars.ostergaard@velo.example,audit@velo.example',
    );
    assert.match(
      String(request.headers.authorization),
      /^Signature version="1",keyId="ocid1\.tenancy\.oc1\.\.velo\/ocid1\.user\.oc1\.\.velo\/12:34/,
    );
    const parsed = await simpleParser(request.text);
    assert.equal(parsed.subject, 'Your rental is ready');
    assert.equal(parsed.headers.get('x-rental-id'), 'R-1001');
    // Bcc is in the envelope only.
    assert.doesNotMatch(request.text, /^Bcc:/im);
    assert.match(request.text, /^Reply-To: support@velo\.example$/m);
    testMatch.same(parsed.attachments.map((a) => [a.filename, a.cid ?? null]).sort(), [
      ['logo.png', 'logo'],
      ['rental.txt', null],
    ]);
  });

  test('[email-t153] a suppressed recipient is not accepted; an answer without an envelope fails', async () => {
    const email = await connected();
    api.next.push(sentOf(7, ['ada@mail.example']), { body: { suppressedRecipients: [] } });
    const sent = await email.send({
      to: ['zofia.wojcik@mail.example', 'ada@mail.example'],
      subject: 'Hi',
      text: 'x',
    });
    testMatch.same([...sent.accepted], ['zofia.wojcik@mail.example']);
    await assert.rejects(
      email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'x' }),
      EmailProviderError,
    );
  });
});

describe('errors', () => {
  test("[email-t154] OCI's codes first, then the status", async () => {
    const email = await connected();
    const cases: [number, string, EmailErrorClass][] = [
      [401, 'NotAuthenticated', EmailAuthenticationError],
      [404, 'NotAuthorizedOrNotFound', EmailAuthenticationError],
      [429, 'TooManyRequests', EmailQuotaError],
      [400, 'InvalidParameter', EmailRejectedError],
      [400, 'Unknown', EmailRejectedError],
      [503, 'ServiceUnavailable', EmailUnavailableError],
      [500, 'InternalServerError', EmailProviderError],
    ];
    for (const [status, code, cls] of cases) {
      api.next.push(errorOf(status, code));
      const e = await testTool.rejectionOf(email.send(MESSAGE));
      assert.ok(e instanceof cls, `${String(status)} ${code}: ${String(e)}`);
    }
  });

  test('[email-t155] a server nothing listens on, a send that runs out of time', async () => {
    const down = EmailOracle.named('down')
      .configure({ ...KEYS, endpoint: 'http://127.0.0.1:9', from: 'noreply@velo.example' })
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
});

describe('package', () => {
  test('[email-t156] the config', () => {
    assert.equal(EMAIL_ORACLE_CONFIG, 'leyyo.email.oracle.EmailOracleConfig');
  });

  test('[email-t157] the main connection reads EMAIL_ORACLE_*', () => {
    vi.stubEnv('EMAIL_ORACLE_TENANCY_ID', KEYS.tenancyId);
    vi.stubEnv('EMAIL_ORACLE_USER_ID', KEYS.userId);
    vi.stubEnv('EMAIL_ORACLE_FINGERPRINT', KEYS.fingerprint);
    vi.stubEnv('EMAIL_ORACLE_PRIVATE_KEY', KEYS.privateKey.replace(/\n/g, '\\n'));
    vi.stubEnv('EMAIL_ORACLE_REGION', KEYS.region);
    vi.stubEnv('EMAIL_ORACLE_COMPARTMENT_ID', KEYS.compartmentId);
    vi.stubEnv('EMAIL_ORACLE_FROM', 'noreply@velo.example');
    vi.stubEnv('EMAIL_ORACLE_TEST_TO', 'ada@mail.example');
    const email = EmailOracle.configure(EMAIL_ORACLE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    assert.equal(email.name, 'main');
    testMatch.like(email.$leyyo.options(), {
      tenancyId: KEYS.tenancyId,
      region: KEYS.region,
      compartmentId: KEYS.compartmentId,
    });
  });

  test('[email-t158] the key, the account and the region are sealed', () => {
    const sealed = registry
      .decoratorsOf(EmailOracleConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    assert.equal(sealed.length, 8);
    testMatch.same(sealed, [
      'compartmentId',
      'endpoint',
      'fingerprint',
      'passphrase',
      'privateKey',
      'region',
      'tenancyId',
      'userId',
    ]);
  });

  test('[email-t343] a refused connection leaves the message unsent, a send that ran out of time unknown', async () => {
    const message = { to: 'ada@mail.example', subject: 'Hi', text: 'x' };
    const email = await connected({ callTimeoutMs: 300 });
    api.next.push('hang');
    const late = await testTool.rejectionOf(email.send(message));
    assert.ok(late instanceof EmailTimeoutError);
    testMatch.like(late.params, { recipients: { unsent: 0, unknown: 1 } });
    emails.$testReset();
    // A port nothing listens on; fetch itself refuses well-known ones (`bad port`).
    const server = createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    server.close();
    await once(server, 'close');
    const down = await connected({ endpoint: `http://127.0.0.1:${String(port)}` });
    const refused = await testTool.rejectionOf(down.send(message));
    assert.ok(refused instanceof EmailUnavailableError);
    testMatch.like(refused.params, { recipients: { unsent: 1, unknown: 0 } });
  });
});
