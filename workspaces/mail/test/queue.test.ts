import { afterEach, beforeEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { BaseError, DeveloperError, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { emails, EmailQuotaError, EmailTimeoutError, type EmailAttachment } from '@leyyo/email';
import { EmailMemory } from '@leyyo/email/testing';
import { Mail, mailer, type MailContent, type MailEnvelope } from '@leyyo/email-mail';
import { MAIL_QUEUE, mailQueue, type MailJobData } from '@leyyo/email-mail/queue';
import { queues } from '@leyyo/queue';
import { QueueMemory } from '@leyyo/queue/testing';
import { TemplateMemory } from '@leyyo/template/testing';

const pdf = new Uint8Array([37, 80, 68, 70, 0, 255]);

/** A mail of the tests with a file of bytes and one of text. */
class ReceiptMail extends Mail<{ readonly name: string }> {
  envelope(): MailEnvelope {
    return { to: 'ada@velo.example', subject: 'Your receipt' };
  }

  content(): MailContent<{ readonly name: string }> {
    return { template: 'emails/receipt', data: { name: 'Ada' } };
  }

  override attachments(): readonly EmailAttachment[] {
    return [
      { filename: 'receipt.pdf', content: pdf, contentType: 'application/pdf' },
      { filename: 'note.txt', content: 'thanks', contentId: 'note' },
    ];
  }
}

/** The receipt through the connection `billing`. */
class BillingReceiptMail extends ReceiptMail {
  override readonly connection = 'billing';
}

/** The receipt through a connection nobody attached. */
class ReportsReceiptMail extends ReceiptMail {
  override readonly connection = 'reports';
}

let mail: EmailMemory;
let engine: TemplateMemory;

/** A connected memory queue of the name. */
async function openQueue(name = 'main'): Promise<QueueMemory> {
  const queue = QueueMemory.create(name).configure({}).attach();
  await queue.connect();
  return queue;
}

/** The data of the only job of the queue. */
function onlyJob(queue: QueueMemory): MailJobData {
  const jobs = [...queue.native.values()];
  assert.equal(jobs.length, 1);
  return JSON.parse(jobs[0]?.wire.value ?? '') as MailJobData;
}

beforeEach(async () => {
  engine = TemplateMemory.create()
    .templates({ 'emails/receipt': '<p>Thanks, {{name}}</p>' })
    .attach();
  mail = EmailMemory.create('main').configure({ from: 'noreply@velo.example' }).attach();
  await mail.connect();
});

afterEach(() => {
  queues.$testReset();
  emails.$testReset();
  provider.$testClear('template');
  provider.$testForgetPending();
  mailer.$testReset();
  mailQueue.$testReset();
});

describe('mailQueue', () => {
  test('[email-t303] renders the mail when it is queued, and the worker sends it later with its files', async () => {
    const queue = await openQueue();
    await mailQueue.process();
    const id = await mailQueue.add(new ReceiptMail());
    assert.equal(typeof id, 'string');
    assert.equal(engine.rendered.length, 1, 'rendered when queued');
    await queue.drain();
    assert.equal(engine.rendered.length, 1, 'never rendered again');
    const sent = mail.last;
    assert.equal(sent?.subject, 'Your receipt');
    assert.equal(sent.html, '<p>Thanks, Ada</p>');
    assert.equal(sent.to[0]?.address, 'ada@velo.example');
    assert.deepEqual([...(sent.attachments[0]?.content ?? [])], [...pdf]);
    assert.equal(sent.attachments[0]?.contentType, 'application/pdf');
    assert.equal(Buffer.from(sent.attachments[1]?.content ?? '').toString(), 'thanks');
    assert.equal(sent.attachments[1]?.contentId, 'note');
  });

  test('[email-t304] keeps the job as JSON on the configured queue connection and queue, with the job options given', async () => {
    const queue = await openQueue('mails');
    const billing = EmailMemory.create('billing').configure({ from: 'b@velo.example' }).attach();
    await billing.connect();
    mailQueue.configure({ connection: 'mails', queue: 'billing.send-mail' });
    await mailQueue.add(new BillingReceiptMail(), { delayMs: 60_000, priority: 5 });
    const [job] = [...queue.native.values()];
    assert.equal(job?.queue, 'billing.send-mail');
    assert.equal(job.wire.delayMs, 60_000);
    assert.equal(job.wire.priority, 5);
    const data = onlyJob(queue);
    assert.equal(data.connection, 'billing');
    assert.equal(data.template, 'emails/receipt');
    assert.equal(data.message.html, '<p>Thanks, Ada</p>');
    assert.deepEqual(data.attachments, [
      {
        filename: 'receipt.pdf',
        base64: Buffer.from(pdf).toString('base64'),
        contentType: 'application/pdf',
      },
      { filename: 'note.txt', text: 'thanks', contentId: 'note' },
    ]);
    assert.deepEqual(mailQueue.options, { connection: 'mails', queue: 'billing.send-mail' });
    const sent = await mailQueue.sendJob(data);
    assert.equal(sent.messageId, 'memory-1');
    assert.equal(billing.sent.length, 1);
  });

  test('[email-t305] a mail that was surely not sent fails the try and is sent on the next one', async () => {
    const queue = await openQueue();
    await mailQueue.process();
    mail.failNext(new EmailQuotaError({ connection: 'main', op: 'send' }));
    await mailQueue.add(new ReceiptMail(), { retries: 1, retryDelayMs: 10 });
    await queue.drain();
    assert.equal(mail.sent.length, 1);
    const [job] = [...queue.native.values()];
    assert.equal((await queue.findJob(MAIL_QUEUE, job?.id ?? ''))?.attempts, 2);
  });

  test('[email-t355] a mail that may have gone fails its job at once and is sent again only by hand', async () => {
    const queue = await openQueue();
    await mailQueue.process();
    mail.failNext(new EmailTimeoutError({ connection: 'main', op: 'send' }));
    await mailQueue.add(new ReceiptMail(), { retries: 3, retryDelayMs: 10 });
    await queue.drain();
    assert.equal(mail.sent.length, 0, 'never sent again by itself');
    const [job] = [...queue.native.values()];
    const failed = await queue.findJob(MAIL_QUEUE, job?.id ?? '');
    assert.equal(failed?.state, 'failed');
    assert.equal(failed.attempts, 1);

    mail.failNext(new EmailTimeoutError({ connection: 'main', op: 'send' }));
    const error = await testTool.rejectionOf(mailQueue.sendJob(onlyJob(queue)));
    assert.ok(error instanceof BaseError);
    assert.equal(error.name, 'EmailUncertainSendError');
    assert.equal(error.params['connection'], 'main');
    await mailQueue.sendJob(onlyJob(queue));
    assert.equal(mail.sent.length, 1);
  });

  test('[email-t356] a job with its own Message-ID that may have gone is tried again under the same one', async () => {
    const queue = await openQueue();
    await mailQueue.process();
    mail.failNext(new EmailTimeoutError({ connection: 'main', op: 'send' }));
    const data: MailJobData = {
      connection: 'main',
      template: 'emails/receipt',
      message: {
        to: 'ada@velo.example',
        subject: 's',
        text: 't',
        messageId: '<job-1@velo.example>',
      },
    };
    await queue.add(MAIL_QUEUE, { data, retries: 1, retryDelayMs: 10 });
    await queue.drain();
    assert.equal(mail.sent.length, 1);
    assert.equal(mail.sent[0]?.messageId, '<job-1@velo.example>');
  });

  test('[email-t306] refuses a mail of an unknown e-mail connection before anything is queued', async () => {
    const queue = await openQueue();
    await assert.rejects(
      mailQueue.add(new ReportsReceiptMail()),
      (e: unknown) => e instanceof DeveloperError && e.code === 'leyyo.email.not-found',
    );
    assert.equal(queue.native.size, 0);
  });
});
