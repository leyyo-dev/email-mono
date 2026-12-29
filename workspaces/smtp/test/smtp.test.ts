import { afterEach, describe, onTestFinished, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { BaseError, config, logger, registry, Sealed, transportPolicy } from '@leyyo/core';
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
import {
  closedPort,
  startCutting,
  startSmtp,
  startStalling,
  type StallPoint,
  type TestSmtp,
} from './smtp-server.ts';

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
    // The reply code of the server with its enhanced status is the reason a caller sees (email-22).
    assert.equal(refused.params['reason'], '550 5.1.1');
    const sent = await email.send({
      to: ['blocked@mail.example', 'zofia.wojcik@mail.example'],
      subject: 'Hi',
      text: 'Hello',
    });
    testMatch.same(sent.accepted, ['zofia.wojcik@mail.example']);
  });

  test('[email-t365] the reason keeps the codes of a reply, never its text, which may name the recipient', async () => {
    const server = await serverOf();
    const email = EmailSmtp.configure({
      host: '127.0.0.1',
      port: server.port,
      from: 'noreply@velo.example',
    }).attach();
    await email.connect();
    for (const [text, reason] of [
      ['5.1.1 <zofia.wojcik@mail.example>: user unknown', '554 5.1.1'],
      ['zofia.wojcik@mail.example: user unknown', '554'],
      // No enhanced status: an address of the network, and a class other than the reply's.
      ['5.1.1.7 is blocked', '554'],
      ['4.2.2 mailbox full', '554'],
    ] as const) {
      server.failNext = { at: 'data', code: 554, text };
      const e = await testTool.rejectionOf(
        email.send({ to: 'zofia.wojcik@mail.example', subject: 'Hi', text: 'Hello' }),
      );
      assert.ok(e instanceof EmailRejectedError, String(e));
      assert.equal(e.params['reason'], reason);
      assert.ok(e.message.endsWith(`: ${reason}`), e.message);
      assert.doesNotMatch(e.message + JSON.stringify(e.params), /zofia/);
    }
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
      return {
        verify: () => Promise.resolve(true),
        close: () => undefined,
        use: () => undefined,
      } as never;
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

  test('[email-t318] url and service of .native(...) never replace the host, its TLS or its login', async () => {
    const asked = await serverOf({ login: { user: 'velo', password: 'secret' } });
    const other = await serverOf();
    const address = `127.0.0.1:${String(other.port)}`;
    for (const native of [
      { url: `smtp://${address}/?requireTLS=false&ignoreTLS=true` },
      { service: 'gmail' },
    ]) {
      const email = EmailSmtp.configure({
        host: '127.0.0.1',
        port: asked.port,
        user: 'velo',
        password: 'secret',
        connectTimeoutMs: 2000,
      })
        .native({ ...native, name: 'velo.example' })
        .attach();
      await email.connect();
      await email.send({ from: 'a@velo.example', to: 'b@velo.example', subject: 's', text: 't' });
      const { transporter } = email.native as unknown as {
        transporter: { options: { host: string; port: number; name: string } };
      };
      // The other options of nodemailer stay.
      testMatch.like(transporter.options, {
        host: '127.0.0.1',
        port: asked.port,
        name: 'velo.example',
      });
      await email.close();
      emails.$testReset();
    }
    assert.equal(asked.mails.length, 2);
    assert.equal(other.mails.length, 0);
  });

  test('[email-t321] a login and timeouts of .native(...) that count are not called overridden, and the policy knows the login', async () => {
    const lines = logger.$testCapture();
    const server = await serverOf({ login: { user: 'velo', password: 'secret' } });
    const native = {
      auth: { user: 'velo', pass: 'secret' },
      connectionTimeout: 1234,
      socketTimeout: 5678,
      port: 1,
    };
    const warned = (): unknown[] =>
      lines
        .splice(0)
        .filter((l) => l.message === 'an option of .native(...) is overridden by the options')
        .map((l) => l.fields?.['option']);
    const email = EmailSmtp.configure({
      host: '127.0.0.1',
      port: server.port,
      connectTimeoutMs: 0,
      callTimeoutMs: 0,
    })
      .native(native)
      .attach();
    await email.connect();
    assert.deepEqual(warned(), ['port']);
    await email.close();
    emails.$testReset();
    const own = EmailSmtp.configure({
      host: '127.0.0.1',
      port: server.port,
      user: 'velo',
      password: 'secret',
    })
      .native(native)
      .attach();
    await own.connect();
    testMatch.same(warned(), ['port', 'auth', 'connectionTimeout', 'socketTimeout']);
    EmailSmtp.named('bad')
      .configure({ host: 'smtp.velo.example', insecure: { reason: 'legacy relay' } })
      .native({ ...native, ignoreTLS: true })
      .attach();
    testMatch.like(transportPolicy.exceptions(), [{ name: 'bad', hasCredentials: true }]);
  });
});

describe('sends that wait for a connection of the pool', () => {
  test('[email-t322] a send that timed out while it waited is never sent after all', async () => {
    const server = await serverOf();
    server.delayMs = 600;
    const email = EmailSmtp.configure({
      host: '127.0.0.1',
      port: server.port,
      callTimeoutMs: 1000,
    })
      .native({ maxConnections: 1 })
      .attach();
    await email.connect();
    const send = (subject: string): Promise<unknown> => email.send({ ...MESSAGE, subject });
    const results = await Promise.allSettled(['1', '2', '3', '4'].map((s) => send(s)));
    testMatch.same(
      results.map((r) => r.status),
      ['fulfilled', 'rejected', 'rejected', 'rejected'],
    );
    for (const result of results) {
      if (result.status === 'rejected') {
        assert.ok(result.reason instanceof EmailTimeoutError);
      }
    }
    await testTool.settle(1500);
    // The second was being sent when its time ended: nodemailer cannot stop it. The others waited.
    testMatch.same(
      server.mails.map((m) => m.parsed.subject),
      ['1', '2'],
    );
    server.delayMs = 0;
    await send('5');
    assert.equal(server.mails.at(-1)?.parsed.subject, '5');
  });

  test('[email-t323] as many sends run at once as the pool has connections; closing fails the waiting ones at once', async () => {
    const server = await serverOf();
    server.delayMs = 200;
    const email = EmailSmtp.configure({ host: '127.0.0.1', port: server.port }).attach();
    await email.connect();
    const startedAt = performance.now();
    await Promise.all(Array.from({ length: 10 }, () => email.send(MESSAGE)));
    // Two rounds of nodemailer's 5 connections, neither ten in a row nor ten at once.
    const tookMs = performance.now() - startedAt;
    assert.ok(tookMs >= 390 && tookMs < 1500, `took ${String(tookMs)} ms`);
    server.isHanging = true;
    const waiting = Array.from({ length: 7 }, () => email.send(MESSAGE));
    // nodemailer waits for the five being sent; the server answers them when it closes.
    const running = Promise.allSettled(waiting.slice(0, 5));
    const queued = Promise.allSettled(waiting.slice(5));
    await testTool.settle(50);
    await email.close();
    for (const result of await queued) {
      assert.ok(result.status === 'rejected' && result.reason instanceof EmailUnavailableError);
    }
    await server.close();
    await running;
  });
});

describe('what became of a failed message', () => {
  /** The outcome of a send of `email` that fails: the state of its recipients. */
  const outcomeOf = async (email: EmailSmtp): Promise<unknown> => {
    const e = await testTool.rejectionOf(email.send(MESSAGE));
    assert.ok(e instanceof BaseError);
    const counts = e.params['recipients'] as Readonly<Record<string, number>>;
    return Object.keys(counts).find((k) => Number(counts[k]) > 0);
  };

  test('[email-t335] a connection dropped before the whole message left: surely not sent; after it: unknown', async () => {
    for (const pool of [true, false]) {
      for (const [cutAt, outcome] of [
        ['MAIL FROM', 'unsent'],
        ['DATA', 'unsent'],
        ['body', 'unsent'],
        ['end', 'unknown'],
      ] as const) {
        const relay = await startCutting(cutAt);
        onTestFinished(() => relay.close());
        const email = EmailSmtp.named('tags')
          .configure({ host: '127.0.0.1', port: relay.port, pool })
          .attach();
        await email.connect();
        const large = { filename: 'large.bin', content: new Uint8Array(8_000_000) };
        const e = await testTool.rejectionOf(
          email.send(cutAt === 'body' ? { ...MESSAGE, attachments: [large] } : MESSAGE),
        );
        assert.ok(e instanceof EmailUnavailableError, `${cutAt}: ${String(e)}`);
        const counts = e.params['recipients'] as Readonly<Record<string, number>>;
        assert.equal(counts[outcome], 3, `${cutAt}, pool ${String(pool)}`);
        await email.close();
        emails.$testReset();
      }
    }
  });

  test('[email-t336] a refusal of the message is surely not sent; a server that never answers it leaves it unknown', async () => {
    const server = await serverOf();
    const email = EmailSmtp.configure({
      host: '127.0.0.1',
      port: server.port,
      callTimeoutMs: 300,
    }).attach();
    await email.connect();
    server.failNext = { at: 'data', code: 451, text: '4.3.0 Try again later' };
    assert.equal(await outcomeOf(email), 'unsent');
    server.failNext = { at: 'data', code: 500, text: '5.5.2 Syntax error' };
    assert.equal(await outcomeOf(email), 'unsent');
    server.isHanging = true;
    assert.equal(await outcomeOf(email), 'unknown');
  });

  test('[email-t337] a send that ran out of time while it waited for the pool was surely not sent', async () => {
    const server = await serverOf();
    server.isHanging = true;
    const email = EmailSmtp.configure({ host: '127.0.0.1', port: server.port, callTimeoutMs: 300 })
      .native({ maxConnections: 1 })
      .attach();
    await email.connect();
    assert.deepEqual(await Promise.all([outcomeOf(email), outcomeOf(email)]), [
      'unknown',
      'unsent',
    ]);
  });

  test('[email-t338] a server gone since the open: refused connections leave the message unsent', async () => {
    const server = await serverOf();
    const email = EmailSmtp.configure({ host: '127.0.0.1', port: server.port }).attach();
    await email.connect();
    await server.close();
    assert.equal(await outcomeOf(email), 'unsent');
  });

  /** The counts of the recipients of a send that fails. */
  const countsOf = async (sending: Promise<unknown>): Promise<unknown> => {
    const e = await testTool.rejectionOf(sending);
    assert.ok(e instanceof BaseError, String(e));
    return e.params['recipients'];
  };
  const none = { accepted: 0, refused: 0, unknown: 0, unsent: 0 };

  test('[email-t347] a send whose time runs out before the message was written is stopped: unsent, and nothing arrives later', async () => {
    const points = ['greeting', 'EHLO', 'MAIL', 'RCPT', 'DATA', 'body', 'end'] as const;
    // Many parts: nodemailer writes the next one once the server took the ones before.
    const large = Array.from({ length: 40 }, (_, index) => ({
      filename: `part-${String(index)}.bin`,
      content: new Uint8Array(500_000),
    }));
    const run = async (at: StallPoint, pool: boolean, isPipelining: boolean): Promise<void> => {
      const what = `${at}, pool ${String(pool)}, pipelining ${String(isPipelining)}`;
      const server = await startStalling(900, isPipelining);
      const email = EmailSmtp.named(what.replaceAll(/[^a-z]+/gi, '-').toLowerCase())
        .configure({ host: '127.0.0.1', port: server.port, pool, callTimeoutMs: 500 })
        .native({ maxConnections: 1 })
        .attach();
      await email.connect();
      server.at = at;
      const message = at === 'body' ? { ...MESSAGE, attachments: large } : MESSAGE;
      const e = await testTool.rejectionOf(email.send(message));
      assert.ok(e instanceof EmailTimeoutError, `${what}: ${String(e)}`);
      const state = at === 'end' ? 'unknown' : 'unsent';
      assert.deepEqual(e.params['recipients'], { ...none, [state]: 3 }, what);
      // The server goes on with what it held back.
      await testTool.settle(1000);
      assert.equal(server.received, at === 'end' ? 1 : 0, what);
      // The connection is free for the next one.
      server.at = undefined;
      await email.send(MESSAGE);
      await email.close();
      await server.close();
    };
    await Promise.all(
      points.flatMap((at) =>
        [true, false].flatMap((pool) => [run(at, pool, true), run(at, pool, false)]),
      ),
    );
  });

  test('[email-t348] a message the server refuses is refused, also after it was written', async () => {
    const everyone = [
      'zofia.wojcik@mail.example',
      'lars.ostergaard@velo.example',
      'audit@velo.example',
    ];
    for (const pool of [true, false]) {
      const server = await serverOf({ refused: everyone });
      const strict = EmailSmtp.configure({ host: '127.0.0.1', port: server.port, pool }).attach();
      await strict.connect();
      assert.deepEqual(await countsOf(strict.send(MESSAGE)), { ...none, refused: 3 });
      await strict.close();
      emails.$testReset();
      const open = await serverOf();
      const email = EmailSmtp.configure({ host: '127.0.0.1', port: open.port, pool }).attach();
      await email.connect();
      for (const at of ['mail-from', 'data'] as const) {
        open.failNext = { at, code: 554, text: '5.7.1 Spam' };
        assert.deepEqual(await countsOf(email.send(MESSAGE)), { ...none, refused: 3 }, at);
      }
      await email.close();
      emails.$testReset();
    }
  });

  test('[email-t349] a recipient refused by itself stays refused, whatever becomes of the others', async () => {
    for (const pool of [true, false]) {
      const server = await serverOf({ refused: ['audit@velo.example'] });
      const email = EmailSmtp.configure({
        host: '127.0.0.1',
        port: server.port,
        pool,
        callTimeoutMs: 300,
      }).attach();
      await email.connect();
      server.failNext = { at: 'data', code: 451, text: '4.3.0 Try again later' };
      assert.deepEqual(await countsOf(email.send(MESSAGE)), { ...none, refused: 1, unsent: 2 });
      server.isHanging = true;
      assert.deepEqual(await countsOf(email.send(MESSAGE)), { ...none, refused: 1, unknown: 2 });
      await email.close();
      emails.$testReset();
    }
  });

  test('[email-t350] the sends that wait as the connection closes each get an error of their own', async () => {
    const server = await serverOf();
    server.isHanging = true;
    const email = EmailSmtp.configure({ host: '127.0.0.1', port: server.port })
      .native({ maxConnections: 1 })
      .attach();
    await email.connect();
    const first = testTool.rejectionOf(email.send(MESSAGE).then(() => assert.fail('sent')));
    const one = { ...MESSAGE, cc: [], bcc: [] };
    const waiting = [one, MESSAGE, one].map((m) => testTool.rejectionOf(email.send(m)));
    await testTool.settle(100);
    await email.close();
    const errors = await Promise.all(waiting);
    assert.equal(new Set(errors).size, 3);
    assert.deepEqual(
      errors.map((e) => (e as BaseError).params['recipients']),
      [1, 3, 1].map((unsent) => ({ ...none, unsent })),
    );
    await server.close();
    await first;
  });
});
