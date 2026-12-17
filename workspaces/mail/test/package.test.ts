import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';

describe('package', () => {
  test('[email-t307] keeps the queue apart: the main entry has no queue, the queue entry loads on its own', async () => {
    const main = await import('@leyyo/email-mail');
    assert.equal(typeof main.mailer.send, 'function');
    assert.equal('mailQueue' in main, false, '@leyyo/queue is loaded only by the queue entry');
    const queue = await import('@leyyo/email-mail/queue');
    assert.equal(typeof queue.mailQueue.add, 'function');
    assert.equal(queue.MAIL_QUEUE, 'emails.send-mail');
  });
});
