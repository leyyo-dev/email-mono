import { afterEach, describe, onTestFinished, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, registry, Sealed, transportPolicy } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  EmailAuthenticationError,
  EmailRejectedError,
  EmailTimeoutError,
  EmailUnavailableError,
  emails,
  type EmailMessage,
} from '@leyyo/email';
import { EMAIL_SMTP_CONFIG, EmailSmtp, EmailSmtpConfig } from '@leyyo/email-smtp';
import { nodemailer } from '@leyyo/email-smtp/sdk';
import { closedPort, startSmtp, type TestSmtp } from './smtp-server.ts';

const servers: TestSmtp[] = [];

afterEach(async () => {
  for (const name of ['main', 'tags', 'bad']) {
    await emails.find(name)?.close();
  }
  emails.$testReset();
  for (const server of servers.splice(0)) {
    await server.close();
  }
});

/** A test server, closed after the test. */
async function serverOf(options: Parameters<typeof startSmtp>[0] = {}): Promise<TestSmtp> {
  const server = await startSmtp(options);
  servers.push(server);
  return server;
}

const MESSAGE: EmailMessage = {
  from: 'Velo Rentals <noreply@velo.example>',
  to: { address: 'zofia.wojcik@MAIL.example', name: 'Zofia Wójcik' },
  cc: 'Lars Østergaard <lars.ostergaard@velo.example>',
  bcc: 'audit@velo.example',
  replyTo: 'support@velo.example',
  subject: 'Your rental is ready',
  text: 'Your bike waits at the branch.',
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
  tags: ['rental', 'ready'],
};

describe('the message on the wire', () => {
  test('[email-t195] envelope, headers, bodies and attachments arrive; bcc only in the envelope', async () => {
    const server = await serverOf();
    const email = EmailSmtp.configure({ host: '127.0.0.1', port: server.port }).attach();
    await email.connect();
    const sent = await email.send(MESSAGE);
    assert.match(sent.messageId, /^<.+@.+>$/);
    testMatch.same(sent.accepted, [
      'zofia.wojcik@mail.example',
      'lars.ostergaard@velo.example',
      'audit@velo.example',
    ]);
    const [mail] = server.mails;
    assert.ok(mail !== undefined);
    assert.equal(mail.mailFrom, 'noreply@velo.example');
    testMatch.same(mail.rcptTo, sent.accepted);
    const { parsed } = mail;
    testMatch.like(parsed.from?.value, [{ address: 'noreply@velo.example', name: 'Velo Rentals' }]);
    const to = Array.isArray(parsed.to) ? parsed.to[0] : parsed.to;
    testMatch.like(to?.value, [{ address: 'zofia.wojcik@mail.example', name: 'Zofia Wójcik' }]);
    assert.ok(!Array.isArray(parsed.cc));
    testMatch.like(parsed.cc?.value, [{ address: 'lars.ostergaard@velo.example' }]);
    assert.equal(parsed.bcc, undefined);
    assert.ok(!/^bcc:/im.test(mail.raw));
    testMatch.like(parsed.replyTo?.value, [{ address: 'support@velo.example' }]);
    assert.equal(parsed.subject, 'Your rental is ready');
    assert.equal(parsed.text?.trim(), 'Your bike waits at the branch.');
    // mailparser puts the inline image found by its content id into the HTML.
    assert.equal(parsed.html, '<p>Your bike waits.</p><img src="data:image/png;base64,iVBORw==">');
    assert.ok(mail.raw.includes('cid:logo'));
    assert.equal(parsed.headers.get('x-rental-id'), 'R-1001');
    // Without tagsHeader the tags never reach the recipient.
    assert.ok(!mail.raw.includes('rental, ready'));
    const text = parsed.attachments.find((a) => a.filename === 'rental.txt');
    const logo = parsed.attachments.find((a) => a.filename === 'logo.png');
    testMatch.like(text, { filename: 'rental.txt', contentType: 'text/plain' });
    assert.equal(text?.content.toString('utf8'), 'Rental R-1001');
    testMatch.like(logo, { filename: 'logo.png', contentType: 'image/png', contentId: '<logo>' });
    testMatch.same([...(logo?.content ?? [])], [137, 80, 78, 71]);
  });

  test('[email-t291] the Message-ID of the message is the one that arrives', async () => {
    const server = await serverOf();
    const email = EmailSmtp.configure({ host: '127.0.0.1', port: server.port }).attach();
    await email.connect();
    const messageId = '<rental-R-1001@velo.example>';
    const sent = await email.send({ ...MESSAGE, messageId });
    assert.equal(sent.messageId, messageId);
    assert.equal(server.mails[0]?.parsed.messageId, messageId);
  });

  test('[email-t196] tagsHeader carries the tags; a wrong one stops the connect', async () => {
    const server = await serverOf();
    const email = EmailSmtp.named('tags')
      .configure({ host: '127.0.0.1', port: server.port, tagsHeader: 'X-PM-Tag', pool: false })
      .attach();
    await email.connect();
    await email.send(MESSAGE);
    assert.equal(server.mails[0]?.parsed.headers.get('x-pm-tag'), 'rental, ready');
    const bad = EmailSmtp.named('bad')
      .configure({ host: '127.0.0.1', port: server.port, tagsHeader: 'X Tag:' })
      .attach();
    assert.equal(
      await testTool.rejectionCodeOf(bad.connect()),
      'leyyo.email.smtp.wrong-tags-header',
    );
  });
});

describe('login', () => {
  test('[email-t197] the right credentials open and send; ping verifies', async () => {
    const server = await serverOf({ login: { user: 'velo', password: 'Fener77!!' } });
    const email = EmailSmtp.configure({
      host: '127.0.0.1',
      port: server.port,
      user: 'velo',
      password: 'Fener77!!',
      from: 'noreply@velo.example',
    }).attach();
    await email.connect();
    await email.ping();
    await email.send({ to: 'zofia.wojcik@mail.example', subject: 'Hi', text: 'Hello' });
    assert.equal(server.mails.length, 1);
  });

  test('[email-t198] refused credentials stop the connect with EmailAuthenticationError', async () => {
    const server = await serverOf({ login: { user: 'velo', password: 'Fener77!!' } });
    const email = EmailSmtp.configure({
      host: '127.0.0.1',
      port: server.port,
      user: 'velo',
      password: 'wrong',
    }).attach();
    const e = await testTool.rejectionOf(email.connect());
    assert.ok(e instanceof EmailAuthenticationError, String(e));
    testMatch.like(e.params, { connection: 'main', op: 'connect' });
    assert.equal(email.isConnected, false);
  });
});

describe('refusals and failures', () => {
  test('[email-t199] a refused recipient: rejected alone with its reply as reason, dropped from accepted with others', async () => {
    const server = await serverOf({ refused: ['blocked@mail.example'] });
    const email = EmailSmtp.configure({
      host: '127.0.0.1',
      port: server.port,
      from: 'noreply@velo.example',
    }).attach();
    await email.connect();
    const refused = await testTool.rejectionOf(
      email.send({ to: 'blocked@mail.example', subject: 'Hi', text: 'Hello' }),
    );
    assert.ok(refused instanceof EmailRejectedError, String(refused));
    // The reply code of the server is the reason a caller sees (email-22).
    assert.match(String(refused.params['reason']), /^5\d\d$|^EENVELOPE$/);
    const sent = await email.send({
      to: ['blocked@mail.example', 'zofia.wojcik@mail.example'],
      subject: 'Hi',
      text: 'Hello',
    });
    testMatch.same(sent.accepted, ['zofia.wojcik@mail.example']);
  });

  test('[email-t200] a server that never answers the message fails the send with EmailTimeoutError', async () => {
    const server = await serverOf();
    server.isHanging = true;
    const email = EmailSmtp.configure({
      host: '127.0.0.1',
      port: server.port,
      from: 'noreply@velo.example',
      callTimeoutMs: 300,
    }).attach();
    await email.connect();
    const e = await testTool.rejectionOf(
      email.send({ to: 'zofia.wojcik@mail.example', subject: 'Hi', text: 'Hello' }),
    );
    assert.ok(e instanceof EmailTimeoutError, String(e));
    assert.equal(server.mails.length, 0);
  });

  test('[email-t201] a port nothing listens on fails the connect with EmailUnavailableError', async () => {
    const email = EmailSmtp.configure({ host: '127.0.0.1', port: await closedPort() }).attach();
    await assert.rejects(email.connect(), EmailUnavailableError);
  });
});

describe('package', () => {
  test('[email-t202] the config reads EMAIL_SMTP_*; nodemailer is re-exported from /sdk', () => {
    assert.equal(EMAIL_SMTP_CONFIG, 'leyyo.email.smtp.EmailSmtpConfig');
    assert.equal(typeof EmailSmtpConfig, 'function');
    assert.equal(typeof nodemailer.createTransport, 'function');
  });

  test('[email-t287] the server, the login and the pool are sealed', () => {
    const sealed = registry
      .decoratorsOf(EmailSmtpConfig, { def: registry.get(Sealed) })
      .map((e) => e.member)
      .sort();
    assert.equal(sealed.length, 6);
    testMatch.same(sealed, ['host', 'password', 'pool', 'port', 'secure', 'user']);
  });
});

describe('transport policy (common-1660)', () => {
  /** Loads a config of `environment` with `env`, reset after the test. */
  function load(environment: string, env: Record<string, string> = {}): void {
    config.load({ sources: [testTool.source({ DEPLOY_ENV: environment, ...env })] });
    onTestFinished(() => {
      config.$testReset();
      transportPolicy.$testReset();
      vi.restoreAllMocks();
    });
  }

  test('[email-t261] off loopback plain, opportunistic or unverified SMTP is refused at attach in production', () => {
    load('production');
    const host = 'smtp.velo.example';
    for (const native of [
      { requireTLS: false },
      { ignoreTLS: true },
      { tls: { rejectUnauthorized: false } },
    ]) {
      assert.equal(
        testTool.codeOf(() =>
          EmailSmtp.configure({ host, user: 'u', password: 'p' }).native(native).attach(),
        ),
        'leyyo.core.transport.refused',
      );
      emails.$testReset();
    }
    // Required STARTTLS with the certificate checked, or implicit TLS, goes.
    EmailSmtp.configure({ host }).attach();
    emails.$testReset();
    EmailSmtp.configure({ host, port: 465, secure: true }).attach();
    testMatch.same(transportPolicy.exceptions(), []);
  });

  test('[email-t262] an exception with a reason is accepted in production, from the options or EMAIL_SMTP_INSECURE_REASON', () => {
    load('production', {
      EMAIL_SMTP_HOST: 'relay.internal',
      EMAIL_SMTP_INSECURE_REASON: 'relay on a closed network',
    });
    const email = EmailSmtp.configure(EMAIL_SMTP_CONFIG).attach();
    email.$leyyo.options();
    EmailSmtp.named('bad')
      .configure({ host: 'smtp.velo.example', user: 'u', insecure: { reason: 'legacy relay' } })
      .native({ ignoreTLS: true })
      .attach();
    assert.equal(transportPolicy.exceptions().length, 2);
    testMatch.like(transportPolicy.exceptions(), [
      { kind: 'smtp', name: 'main', address: 'relay.internal:587', tls: 'opportunistic' },
      {
        kind: 'smtp',
        name: 'bad',
        tls: 'none',
        hasCredentials: true,
        reason: 'legacy relay',
      },
    ]);
  });

  test('[email-t263] off loopback STARTTLS is required (requireTLS); a server that cannot upgrade fails the connect', async () => {
    load('test');
    const given: unknown[] = [];
    vi.spyOn(nodemailer, 'createTransport').mockImplementation((options: unknown) => {
      given.push(options);
      return { verify: () => Promise.resolve(true), close: () => undefined } as never;
    });
    await EmailSmtp.configure({ host: 'smtp.velo.example' }).attach().connect();
    testMatch.like(given, [{ host: 'smtp.velo.example', secure: false, requireTLS: true }]);
    vi.restoreAllMocks();
    // The plain test server offers no STARTTLS: with requireTLS the connect fails.
    const server = await serverOf();
    const email = EmailSmtp.named('tags')
      .configure({ host: '127.0.0.1', port: server.port })
      .native({ requireTLS: true })
      .attach();
    await assert.rejects(email.connect());
    assert.equal(server.mails.length, 0);
  });
});
