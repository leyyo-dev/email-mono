import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { logger } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { EmailInvalidError, emails, type EmailBase, type EmailMessage } from '@leyyo/email';
import { EmailMemory } from '@leyyo/email/testing';
import { veloPeople } from '@leyyo/test-velo';

afterEach(() => {
  emails.$testReset();
});

/** A person of Velo by id. */
function person(id: string): { address: string; name: string } {
  const found = veloPeople.find((p) => p.id === id);
  assert.ok(found !== undefined, id);
  return { address: found.email, name: `${found.givenName} ${found.familyName ?? ''}`.trim() };
}

/** An open memory connection whose default sender is the Velo noreply address. */
async function memory(name = 'main'): Promise<EmailMemory> {
  const email = EmailMemory.create(name)
    .configure({ from: 'Velo <noreply@velo.example>' })
    .attach();
  await email.connect();
  return email;
}

describe('the message drivers get', () => {
  test('[email-t95] every recipient becomes a checked mailbox, its domain in lower case', async () => {
    const email = await memory();
    const defne = person('defne-yildirim');
    await email.send({
      to: [defne, 'Zofia.Wojcik@MAIL.Example'],
      cc: '"Østergaard, Lars" <lars.ostergaard@velo.example>',
      bcc: 'audit@velo.example',
      subject: '  Your rental is ready  ',
      text: 'Your bike waits at the branch.',
    });
    const sent = email.last;
    assert.ok(sent !== undefined);
    testMatch.same(sent.from, {
      address: 'noreply@velo.example',
      name: 'Velo',
      formatted: '"Velo" <noreply@velo.example>',
    });
    testMatch.same(sent.to, [
      {
        address: defne.address,
        name: defne.name,
        formatted: `"${defne.name}" <${defne.address}>`,
      },
      // The local part keeps its case; only the domain is lower case.
      {
        address: 'Zofia.Wojcik@mail.example',
        formatted: 'Zofia.Wojcik@mail.example',
      },
    ]);
    testMatch.same(sent.cc, [
      {
        address: 'lars.ostergaard@velo.example',
        name: 'Østergaard, Lars',
        formatted: '"Østergaard, Lars" <lars.ostergaard@velo.example>',
      },
    ]);
    testMatch.same(
      sent.bcc.map((a) => a.address),
      ['audit@velo.example'],
    );
    testMatch.same(sent.recipients, [
      defne.address,
      'Zofia.Wojcik@mail.example',
      'lars.ostergaard@velo.example',
      'audit@velo.example',
    ]);
    assert.equal(sent.subject, 'Your rental is ready');
    testMatch.same(sent.attachments, []);
    testMatch.same(sent.headers, {});
    testMatch.same(sent.tags, []);
  });

  test('[email-t96] a quote or a backslash in a name is escaped in the formatted mailbox', async () => {
    const email = await memory();
    await email.send({
      to: { address: 'ada@mail.example', name: 'Ada "The Countess" \\ Lovelace' },
      subject: 'Hi',
      text: 'Hi',
    });
    assert.equal(
      email.last?.to[0]?.formatted,
      '"Ada \\"The Countess\\" \\\\ Lovelace" <ada@mail.example>',
    );
  });

  test('[email-t97] the message sender wins over the connection, and replyTo is kept', async () => {
    const email = await memory();
    const lars = person('lars-ostergaard');
    await email.send({
      from: lars,
      replyTo: 'support@velo.example',
      to: 'zofia.wojcik@mail.example',
      subject: 'Your repair',
      html: '<p>Done</p>',
    });
    const sent = email.last;
    assert.ok(sent !== undefined);
    assert.equal(sent.from.address, lars.address);
    assert.equal(sent.replyTo?.address, 'support@velo.example');
    assert.equal(sent.html, '<p>Done</p>');
    // Only HTML given: the text part is written from it (email-email-t358).
    assert.equal(sent.text, 'Done');
  });

  test('[email-t98] text content of an attachment becomes UTF-8 bytes; a recipient twice is one', async () => {
    const email = await memory();
    await email.send({
      to: 'ada@mail.example',
      cc: 'ada@MAIL.example',
      subject: 'Invoice',
      text: 'Attached',
      attachments: [{ filename: 'note.txt', content: 'çay', contentType: 'text/plain' }],
      headers: { 'List-Unsubscribe': '<mailto:unsubscribe@velo.example>' },
      tags: ['invoice'],
    });
    const sent = email.last;
    assert.ok(sent !== undefined);
    testMatch.same([...(sent.attachments[0]?.content ?? [])], [0xc3, 0xa7, 0x61, 0x79]);
    testMatch.same(sent.recipients, ['ada@mail.example']);
    testMatch.same(sent.headers, { 'List-Unsubscribe': '<mailto:unsubscribe@velo.example>' });
    testMatch.same(sent.tags, ['invoice']);
  });

  test('[email-t99] a template message keeps its id and data, without a body; the subject is optional', async () => {
    const email = await memory();
    const data = { name: 'Ada', rental: { id: 'R-1001', bikes: 2 } };
    await email.send({ to: 'ada@mail.example', template: { id: '  welcome  ', data } });
    const sent = email.last;
    assert.ok(sent !== undefined);
    testMatch.same(sent.template, { id: 'welcome', data });
    assert.equal(sent.subject, undefined);
    assert.equal(sent.text, undefined);
    assert.equal(sent.html, undefined);
    await email.send({ to: 'ada@mail.example', subject: ' Welcome ', template: { id: '17' } });
    testMatch.same(email.last?.template, { id: '17', data: {} });
    assert.equal(email.last?.subject, 'Welcome');
    // An empty body is no body, as without a template.
    await email.send({ to: 'ada@mail.example', text: '', template: { id: 'welcome' } });
    const last = email.sent.at(-1);
    assert.ok(last !== undefined);
    assert.equal(last.text, undefined);
  });
});

describe('template data', () => {
  test('[email-t284] the data of a template is never logged: sent, failed or refused, at every level', async () => {
    const lines = logger.$testCapture();
    logger.useRules({ levelOf: () => 'trace', piiKeys: () => [] }).rulesChanged();
    try {
      const email = await memory();
      const data = { name: 'Ada', secret: 'data-only-7f3a' };
      await email.send({ to: 'ada@mail.example', template: { id: 'welcome', data } });
      email.failNext(new Error('smtp said no'));
      await assert.rejects(
        email.send({ to: 'ada@mail.example', template: { id: 'welcome', data } }),
      );
      await assert.rejects(
        email.send({ to: 'ada@mail.example', text: 'Hi', template: { id: 'welcome', data } }),
        EmailInvalidError,
      );
      await email.close();
      await logger.flush();
      assert.equal(email.sent.length, 1);
      // The capture takes trace lines: a probe of the test is there, the data is not.
      logger.named('leyyo.email.test').trace('probe');
      assert.ok(lines.some((l) => l.message === 'probe'));
      assert.ok(!JSON.stringify(lines).includes('data-only-7f3a'));
    } finally {
      logger.$testReset();
    }
  });
});

describe('invalid messages', () => {
  test('[email-t100] each wrong part fails with EmailInvalidError naming it, and nothing is sent', async () => {
    const email = await memory();
    const base: EmailMessage = { to: 'ada@mail.example', subject: 'Hi', text: 'Hi' };
    const cases: [string, EmailMessage][] = [
      ['from', { ...base, from: 'not an address' }],
      ['to', { ...base, to: [] }],
      ['to', { ...base, to: 'ada@' }],
      ['to', { ...base, to: 'ada@mail..example' }],
      ['to', { ...base, to: { address: 'ada@mail.example', name: 'Ada\r\nBcc: x@mail.example' } }],
      ['cc', { ...base, cc: ['@mail.example'] }],
      ['bcc', { ...base, bcc: 'ada mail.example' }],
      ['reply-to', { ...base, replyTo: 'nobody' }],
      ['subject', { ...base, subject: '' }],
      ['subject', { ...base, subject: 'Hi\nthere' }],
      ['body', { to: 'ada@mail.example', subject: 'Hi', html: '  ' }],
      [
        'attachments',
        { ...base, attachments: [{ filename: 'a.txt', content: 'a', contentType: 'text' }] },
      ],
      [
        'attachments',
        { ...base, attachments: [{ filename: 'a.png', content: 'a', contentId: '<x>' }] },
      ],
      ['headers', { ...base, headers: { Subject: 'Other' } }],
      ['headers', { ...base, headers: { 'Bad Name': 'x' } }],
      ['tags', { ...base, tags: [''] }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(email.send(message));
      assert.ok(e instanceof EmailInvalidError, field);
      testMatch.like(e.params, { connection: 'main', field, $status: 400 });
    }
    testMatch.same(email.sent, []);
  });

  test('[email-t101] without a sender in the message or the connection the message is invalid', async () => {
    const email = EmailMemory.create().configure({}).attach();
    await email.connect();
    const e = await testTool.rejectionOf(
      email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hi' }),
    );
    assert.ok(e instanceof EmailInvalidError);
    assert.equal(e.params['field'], 'from');
  });

  test('[email-t102] a from of the options that is no mailbox stops the connect', async () => {
    const email = EmailMemory.create().configure({ from: 'Velo' }).attach();
    assert.equal(await testTool.rejectionCodeOf(email.connect()), 'leyyo.email.wrong-from');
    assert.equal(email.isConnected, false);
  });

  test('[email-t103] a template excludes a body; without one the subject is required', async () => {
    const email = await memory();
    const template = { id: 'welcome' };
    const cases: [string, EmailMessage][] = [
      ['body', { to: 'ada@mail.example', template, text: 'Hi' }],
      ['body', { to: 'ada@mail.example', template, html: '<p>Hi</p>' }],
      ['subject', { to: 'ada@mail.example', template, subject: ' ' }],
      ['subject', { to: 'ada@mail.example', template, subject: 'Hi\r\nBcc: x@mail.example' }],
      ['template', { to: 'ada@mail.example', template: { id: '' } }],
      ['template', { to: 'ada@mail.example', template: { id: 'wel\ncome' } }],
      [
        'template',
        {
          to: 'ada@mail.example',
          template: { id: 'welcome', data: [] as unknown as Record<string, unknown> },
        },
      ],
      ['subject', { to: 'ada@mail.example', text: 'Hi' }],
    ];
    for (const [field, message] of cases) {
      const e = await testTool.rejectionOf(email.send(message));
      assert.ok(e instanceof EmailInvalidError, field);
      testMatch.like(e.params, { connection: 'main', field, $status: 400 });
    }
    testMatch.same(email.sent, []);
  });

  test('[email-t290] a message keeps its own Message-ID; a malformed one, or one a driver cannot set, is refused before the call', async () => {
    const email = await memory();
    const messageId = '<rental-R-1001.try@velo.example>';
    const sent = await email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hi', messageId });
    assert.equal(sent.messageId, messageId);
    assert.equal(email.last?.messageId, messageId);
    for (const wrong of ['rental@velo.example', '<a b@velo.example>', '<a@b>\r\nBcc: x@y', '<a>']) {
      const e = await testTool.rejectionOf(
        email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hi', messageId: wrong }),
      );
      assert.ok(e instanceof EmailInvalidError, wrong);
      testMatch.like(e.params, { field: 'message-id' });
    }
    const own = await memory('own-id');
    // As a driver whose provider makes its own Message-ID.
    Object.defineProperty(own, 'canSetMessageId', { get: () => false });
    const e = await testTool.rejectionOf(
      own.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hi', messageId }),
    );
    assert.ok(e instanceof EmailInvalidError);
    testMatch.like(e.params, { connection: 'own-id', field: 'message-id', op: 'send' });
    testMatch.same(own.sent, []);
  });

  test('[email-t366] an application reads from outside whether a driver takes a Message-ID or an idempotencyKey', async () => {
    const email: EmailBase = await memory();
    assert.equal(email.canSetMessageId, true);
    const own: EmailBase = await memory('own-id');
    Object.defineProperty(own, 'canSetMessageId', { get: () => false });
    const message = { to: 'ada@mail.example', subject: 'Hi', text: 'Hi' };
    const e = await testTool.rejectionOf(own.send({ ...message, idempotencyKey: 'job-1' }));
    testMatch.like((e as EmailInvalidError).params, { field: 'message-id' });
    await own.send({ ...message, ...(own.canSetMessageId ? { idempotencyKey: 'job-1' } : {}) });
  });

  test('[email-t358] a message with HTML only gets a text part written from it; text: false sends the HTML alone (nvl-1043)', async () => {
    const email = await memory();
    const html = [
      '<!DOCTYPE html><html><head><title>Welcome</title><style>p { color: red; }</style></head>',
      '<body><h1>Hello Hans!</h1>\n<p>Your account is <b>ready</b>.<br>Ride&nbsp;safe &amp; see',
      ' you &#8211; soon &#x1F6B2;</p><!-- a note --><ul><li>one</li><li>two</li></ul>',
      '<p><a href="https://velo.example/help">Help</a>, <a href="https://velo.example">https://velo.example</a>,',
      ' <a href="mailto:hello@velo.example">write to us</a>, <a href="#top">top</a></p></body></html>',
    ].join('');
    await email.send({ to: 'ada@mail.example', subject: 'Hi', html });
    assert.equal(
      email.last?.text,
      [
        'Hello Hans!',
        '',
        'Your account is ready.',
        'Ride safe & see you – soon 🚲',
        '',
        '- one',
        '- two',
        '',
        'Help [https://velo.example/help], https://velo.example, write to us [hello@velo.example], top',
      ].join('\n'),
    );
    assert.equal(email.last.html, html);
    // A text given stays; `false` sends the HTML alone.
    await email.send({ to: 'ada@mail.example', subject: 'Hi', html, text: 'Own text' });
    assert.equal(email.last.text, 'Own text');
    await email.send({ to: 'ada@mail.example', subject: 'Hi', html, text: false });
    assert.equal(email.last.text, undefined);
    // HTML without text: no text part, and `text: false` alone is no body.
    await email.send({ to: 'ada@mail.example', subject: 'Hi', html: '<img src="cid:logo">' });
    assert.equal(email.last.text, undefined);
    const e = await testTool.rejectionOf(
      email.send({ to: 'ada@mail.example', subject: 'Hi', text: false }),
    );
    assert.ok(e instanceof EmailInvalidError);
    testMatch.like(e.params, { field: 'body' });
  });

  test('[email-t357] an idempotency key gives the Message-ID with the domain of the sender, the same on every try (nvl-1043)', async () => {
    const email = await memory();
    const send = (extra: Partial<EmailMessage>): Promise<{ messageId: string }> =>
      email.send({ to: 'ada@mail.example', subject: 'Hi', text: 'Hi', ...extra });
    const first = await send({ idempotencyKey: 'evt-42' });
    const second = await send({ idempotencyKey: 'evt-42' });
    const domain = (email.last?.from.address ?? '').split('@')[1]?.toLowerCase() ?? '';
    assert.ok(domain !== '');
    assert.equal(first.messageId, `<evt-42@${domain}>`);
    assert.equal(second.messageId, first.messageId);
    // The sender of the message, not the default one, gives the domain.
    const own = await send({ idempotencyKey: 'evt-42', from: 'Velo <hello@Velo.Example>' });
    assert.equal(own.messageId, '<evt-42@velo.example>');
    // A key that is no dot-atom is written in base64url.
    const odd = await send({ idempotencyKey: 'job 7/ü' });
    assert.equal(odd.messageId, `<b64.${Buffer.from('job 7/ü').toString('base64url')}@${domain}>`);
    for (const wrong of [
      { idempotencyKey: ' ' },
      { idempotencyKey: 'evt-42', messageId: '<evt-42@velo.example>' },
    ]) {
      const e = await testTool.rejectionOf(send(wrong));
      assert.ok(e instanceof EmailInvalidError);
      testMatch.like(e.params, { field: 'message-id' });
    }
  });
});
