import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { texts } from '@leyyo/common-i18n';
import { DeveloperError, packageAssets, provider } from '@leyyo/core';
import { emails } from '@leyyo/email';
import { EmailMemory } from '@leyyo/email/testing';
import { Mail, mailer, type MailContent, type MailEnvelope } from '@leyyo/email-mail';
import { TemplateMemory } from '@leyyo/template/testing';

/** The data of the order mail. */
interface OrderShippedData {
  readonly name: string;
  readonly order: { readonly no: string };
}

/** A mail of the tests, its parts given in code. */
class OrderShippedMail extends Mail<OrderShippedData> {
  constructor(
    private readonly _envelope: MailEnvelope,
    private readonly _content: MailContent<OrderShippedData> = {
      template: 'emails/order-shipped',
      data: { name: 'Ada', order: { no: 'A-17' } },
    },
  ) {
    super();
  }

  envelope(): MailEnvelope {
    return this._envelope;
  }

  content(): MailContent<OrderShippedData> {
    return this._content;
  }
}

/** The order mail with its files and the connection it names. */
class InvoiceMail extends OrderShippedMail {
  override readonly connection = 'billing';

  override attachments(): Promise<readonly { filename: string; content: string }[]> {
    return Promise.resolve([{ filename: 'invoice.txt', content: 'paid' }]);
  }
}

const to = 'ada@velo.example';
let main: EmailMemory;

/** The HTML engine (escapes HTML) of the templates under test/assets. */
function htmlEngine(name = 'html'): TemplateMemory {
  return TemplateMemory.create(name).attach();
}

/** The text engine: values as they are, the `.text` files. */
function textEngine(name = 'text'): TemplateMemory {
  return TemplateMemory.create(name).template({ escape: 'none', extension: '.text' }).attach();
}

/** Whether an error is the developer error of the key. */
function isKey(code: string): (e: unknown) => boolean {
  return (e) => e instanceof DeveloperError && e.code === code;
}

beforeEach(async () => {
  packageAssets.useAppDir(fileURLToPath(new URL('./assets', import.meta.url)));
  main = EmailMemory.create('main').configure({ from: 'noreply@velo.example' }).attach();
  await main.connect();
});

afterEach(() => {
  emails.$testReset();
  provider.$testClear('template');
  provider.$testForgetPending();
  packageAssets.$testReset();
  texts.$testReset();
  mailer.$testReset();
});

describe('mailer.send', () => {
  test('[email-t292] renders the HTML and the text body from the templates and sends them with the envelope', async () => {
    htmlEngine();
    textEngine();
    const sent = await mailer.send(
      new OrderShippedMail({
        to: ['Ada Lovelace <ada@velo.example>'],
        cc: 'grace@velo.example',
        bcc: ['alan@velo.example'],
        replyTo: 'support@velo.example',
        subject: 'Your order shipped',
        headers: { 'List-Unsubscribe': '<https://velo.example/u>' },
        tags: ['orders'],
      }),
    );
    assert.equal(sent.messageId, 'memory-1');
    const last = main.last;
    assert.equal(last?.subject, 'Your order shipped');
    assert.equal(last.html, '<p>Hello Ada, order A-17 is on its way.</p>\n');
    assert.equal(last.text, 'Hello Ada, order A-17 is on its way.\n');
    assert.deepEqual(
      last.to.map((i) => i.formatted),
      ['"Ada Lovelace" <ada@velo.example>'],
    );
    assert.deepEqual(
      [last.cc[0]?.address, last.bcc[0]?.address, last.replyTo?.address, last.from.address],
      ['grace@velo.example', 'alan@velo.example', 'support@velo.example', 'noreply@velo.example'],
    );
    assert.deepEqual(last.headers, { 'List-Unsubscribe': '<https://velo.example/u>' });
    assert.deepEqual(last.tags, ['orders']);
  });

  test('[email-t293] without a text template of the name, or without a text engine, the text part is written from the HTML', async () => {
    htmlEngine();
    textEngine();
    const welcome = new OrderShippedMail(
      { to, subject: 'Welcome' },
      { template: 'emails/welcome', data: { name: 'Ada', order: { no: '' } } },
    );
    await mailer.send(welcome);
    assert.equal(main.last?.html, '<p>Welcome, Ada!</p>\n');
    // Written from the HTML by @leyyo/email (email-t358).
    assert.equal(main.last.text, 'Welcome, Ada!');
    provider.$testClear('template');
    htmlEngine();
    await mailer.send(new OrderShippedMail({ to, subject: 'Shipped' }));
    assert.ok((main.sent.at(-1)?.text ?? '') !== '');
    assert.equal(main.sent.length, 2);
  });

  test('[email-t294] escapes values in the HTML body only', async () => {
    htmlEngine();
    textEngine();
    await mailer.send(
      new OrderShippedMail(
        { to, subject: 'Shipped' },
        { template: 'emails/order-shipped', data: { name: 'Tom & <Jerry>', order: { no: '1' } } },
      ),
    );
    assert.equal(main.last?.html, '<p>Hello Tom &amp; &lt;Jerry&gt;, order 1 is on its way.</p>\n');
    assert.equal(main.last.text, 'Hello Tom & <Jerry>, order 1 is on its way.\n');
  });

  test('[email-t295] shows a subject given as a text key in the language of the call, filled with its params', async () => {
    htmlEngine();
    texts.ota.apply(
      'en',
      { 'shop.mail': { 'order-shipped': 'Order {{no}} shipped' } },
      { actor: 'test' },
    );
    const mail = new OrderShippedMail({
      to,
      subject: { root: 'shop.mail', key: 'order-shipped', params: { no: 'A-17' } },
    });
    await mailer.send(mail);
    assert.equal(main.last?.subject, 'Order A-17 shipped');
    const missing = new OrderShippedMail({ to, subject: { root: 'shop.mail', key: 'missing' } });
    assert.equal((await mailer.preview(missing)).subject, 'missing');
  });

  test('[email-t296] goes through the connection the mail names, else the one of the mailer, else main', async () => {
    htmlEngine();
    const billing = EmailMemory.create('billing')
      .configure({ from: 'billing@velo.example' })
      .attach();
    await billing.connect();
    await mailer.send(new InvoiceMail({ to, subject: 'Invoice' }));
    assert.equal(billing.sent.length, 1);
    const file = billing.last?.attachments[0];
    assert.equal(file?.filename, 'invoice.txt');
    assert.equal(Buffer.from(file.content).toString(), 'paid');
    mailer.configure({ connection: 'billing' });
    await mailer.send(new OrderShippedMail({ to, subject: 'Shipped' }));
    assert.equal(billing.sent.length, 2);
    assert.equal(main.sent.length, 0);
    assert.equal(mailer.options.connection, 'billing');
  });
});

describe('mailer.preview', () => {
  test('[email-t297] renders the mail as send would give it, and sends nothing', async () => {
    htmlEngine();
    textEngine();
    const preview = await mailer.preview(new InvoiceMail({ to, subject: 'Invoice', tags: ['x'] }));
    assert.deepEqual(preview, {
      to,
      tags: ['x'],
      connection: 'billing',
      template: 'emails/order-shipped',
      subject: 'Invoice',
      html: '<p>Hello Ada, order A-17 is on its way.</p>\n',
      text: 'Hello Ada, order A-17 is on its way.\n',
      attachments: [{ filename: 'invoice.txt', content: 'paid' }],
    });
    assert.equal(main.sent.length, 0);
    assert.equal(emails.find('billing'), undefined, 'the connection is not asked for');
  });
});

describe('engines', () => {
  test('[email-t298] refuses a mail without an HTML engine, or with an engine name nobody attached', async () => {
    const mail = new OrderShippedMail({ to, subject: 'Shipped' });
    await assert.rejects(mailer.send(mail), isKey('leyyo.email.mail.no-engine'));
    textEngine();
    await assert.rejects(mailer.preview(mail), isKey('leyyo.email.mail.no-engine'));
    htmlEngine();
    mailer.configure({ html: 'mustache' });
    await assert.rejects(mailer.preview(mail), (e: unknown) => {
      assert.ok(e instanceof DeveloperError && e.code === 'leyyo.email.mail.no-engine');
      assert.equal(e.params['engine'], 'mustache');
      assert.equal(typeof e.params['fix'], 'string');
      return true;
    });
    mailer.configure({ html: 'html', text: 'plain' });
    await assert.rejects(mailer.preview(mail), isKey('leyyo.email.mail.no-engine'));
  });

  test('[email-t299] asks for a name when several engines escape alike, and takes the engine named or given', async () => {
    const html = htmlEngine();
    htmlEngine('second');
    const text = textEngine();
    textEngine('other-text');
    const mail = new OrderShippedMail({ to, subject: 'Shipped' });
    await assert.rejects(mailer.preview(mail), isKey('leyyo.email.mail.many-engines'));
    mailer.configure({ html: 'second' });
    await assert.rejects(mailer.preview(mail), (e: unknown) => {
      assert.ok(e instanceof DeveloperError && e.code === 'leyyo.email.mail.many-engines');
      assert.deepEqual(e.params['engines'], ['text', 'other-text']);
      return true;
    });
    mailer.configure({ html, text });
    const preview = await mailer.preview(mail);
    assert.equal(preview.text, 'Hello Ada, order A-17 is on its way.\n');
    assert.equal(html.rendered.length, 1);
    mailer.configure({ html: 'second', text: 'text' });
    assert.equal(
      (await mailer.preview(mail)).html,
      '<p>Hello Ada, order A-17 is on its way.</p>\n',
    );
    assert.equal(html.rendered.length, 1);
  });

  test('[email-t300] sends HTML bodies only with text: false', async () => {
    htmlEngine();
    const text = textEngine();
    mailer.configure({ text: false });
    await mailer.send(new OrderShippedMail({ to, subject: 'Shipped' }));
    assert.equal(main.last?.text, undefined);
    assert.equal(text.rendered.length, 0);
  });
});

describe('failures', () => {
  test('[email-t301] a missing HTML template and an unknown connection fail with their developer errors', async () => {
    htmlEngine();
    textEngine();
    const missing = new OrderShippedMail(
      { to, subject: 'Shipped' },
      { template: 'emails/missing', data: { name: 'Ada', order: { no: '1' } } },
    );
    await assert.rejects(mailer.send(missing), isKey('leyyo.template.not-found'));
    mailer.configure({ connection: 'reports' });
    await assert.rejects(
      mailer.send(new OrderShippedMail({ to, subject: 'Shipped' })),
      isKey('leyyo.email.not-found'),
    );
    assert.equal(main.sent.length, 0);
  });

  test('[email-t302] a text template that cannot be rendered fails the mail, never drops its text', async () => {
    htmlEngine();
    textEngine();
    const broken = new OrderShippedMail(
      { to, subject: 'Shipped' },
      { template: 'emails/broken', data: { name: 'Ada', order: { no: '1' } } },
    );
    await assert.rejects(mailer.send(broken), isKey('leyyo.template.invalid-template'));
    assert.equal(main.sent.length, 0);
  });
});
