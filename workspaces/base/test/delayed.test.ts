import { afterEach, beforeEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import type { DeveloperError } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { delayedJobs } from '@leyyo/delayed';
import { memoryDelayedStore } from '@leyyo/delayed/testing';
import { emails, EmailTimeoutError } from '@leyyo/email';
import { emailSchedule } from '@leyyo/email/delayed';
import { EmailMemory } from '@leyyo/email/testing';
import { FakeEmail, fakeLibraryError } from './fake.ts';

const HOUR = 3_600_000;
const later = (ms: number): Date => new Date(Date.now() + ms);
let mail: EmailMemory;

beforeEach(async () => {
  delayedJobs.attachMemory();
  mail = EmailMemory.create('main').configure({ from: 'noreply@velo.example' }).attach();
  await mail.connect();
});

afterEach(() => {
  delayedJobs.$testReset();
  emails.$testReset();
});

describe('scheduled mail', () => {
  test('[email-t246] sends at its time through the connection of its name, with its attachments', async () => {
    const pdf = new Uint8Array([37, 80, 68, 70]);
    await emailSchedule.send(
      'main',
      {
        to: 'ada@velo.example',
        subject: 'Your invoice',
        text: 'Attached.',
        attachments: [
          { filename: 'invoice.pdf', content: pdf, contentType: 'application/pdf' },
          { filename: 'note.txt', content: 'thanks' },
        ],
      },
      { delayMs: HOUR },
    );
    await delayedJobs.runDue(later(HOUR / 2));
    assert.equal(mail.sent.length, 0);
    assert.equal((await delayedJobs.runDue(later(2 * HOUR))).ran, 1);
    const [sent] = mail.sent;
    assert.equal(sent?.subject, 'Your invoice');
    assert.equal(sent.attachments.length, 2);
    assert.deepEqual([...Buffer.from(sent.attachments[0]?.content ?? '')], [...pdf]);
    assert.equal(Buffer.from(sent.attachments[1]?.content ?? '').toString(), 'thanks');
  });

  test('[email-t247] parks at once a mail the connection refuses as invalid', async () => {
    const scheduled = await emailSchedule.send(
      'main',
      { to: 'not an address', subject: 's', text: 't' },
      { delayMs: 0 },
    );
    assert.equal((await delayedJobs.runDue(later(1000))).parked, 1);
    assert.equal((await delayedJobs.find(scheduled.id))?.attempt, 1);
  });

  test('[email-t285] at least once: a pod that dies right after the send sends it again once its claim ends', async () => {
    // The pod dies after the send, before it writes that the job ran: its removal never happens.
    const store = memoryDelayedStore();
    let isDying = true;
    const remove = store.remove.bind(store);
    store.remove = (id, owner) => {
      if (isDying) {
        isDying = false;
        return Promise.resolve();
      }
      return remove(id, owner);
    };
    delayedJobs.$testReset();
    delayedJobs.attach('main', store);
    await emailSchedule.send(
      'main',
      { to: 'ada@velo.example', subject: 's', text: 't' },
      {
        delayMs: 0,
      },
    );
    await delayedJobs.runDue(later(1000));
    assert.equal(mail.sent.length, 1);
    // While the dead pod's claim holds, nobody sends it; after it, another round sends it again.
    assert.equal((await delayedJobs.runDue(later(2000))).ran, 0);
    assert.equal(mail.sent.length, 1);
    assert.equal((await delayedJobs.runDue(later(HOUR))).ran, 1);
    assert.equal(mail.sent.length, 2);
  });

  test('[email-t332] a mail that may have gone is parked at once; one that never went is tried again', async () => {
    const fake = FakeEmail.create('fake').configure({ from: 'noreply@velo.example' }).attach();
    await fake.connect();
    const message = { to: 'ada@velo.example', subject: 's', text: 't' };
    fake.native.next = fakeLibraryError({ code: 'ECONNRESET' });
    const uncertain = await emailSchedule.send('fake', message, { delayMs: 0 });
    assert.equal((await delayedJobs.runDue(later(1000))).parked, 1);
    const parked = await delayedJobs.find(uncertain.id);
    assert.equal(parked?.lastError?.name, 'EmailUncertainSendError');
    assert.equal(parked.attempt, 1);
    fake.native.next = fakeLibraryError({ code: 'ECONNREFUSED' });
    const refused = await emailSchedule.send('fake', message, { delayMs: 0 });
    assert.equal((await delayedJobs.runDue(later(1000))).failed, 1);
    assert.equal((await delayedJobs.find(refused.id))?.parkedAt, undefined);
  });

  test('[email-t364] a refused mail is parked with the code of the provider in its last error', async () => {
    const fake = FakeEmail.create('fake').configure({ from: 'noreply@velo.example' }).attach();
    await fake.connect();
    fake.native.next = fakeLibraryError({ status: 422, answer: '550 5.1.1' });
    const refused = await emailSchedule.send(
      'fake',
      { to: 'ada@velo.example', subject: 's', text: 't' },
      { delayMs: 0 },
    );
    assert.equal((await delayedJobs.runDue(later(1000))).parked, 1);
    const lastError = (await delayedJobs.find(refused.id))?.lastError;
    assert.match(lastError?.message ?? '', /: 550 5\.1\.1$/);
    assert.doesNotMatch(JSON.stringify(lastError), /ada@/);
  });

  test('[email-t333] a mail with its own Message-ID that may have gone is tried again under the same one', async () => {
    await emailSchedule.send(
      'main',
      { to: 'ada@velo.example', subject: 's', text: 't', messageId: '<job-1@velo.example>' },
      { delayMs: 0 },
    );
    mail.failNext(new EmailTimeoutError({ connection: 'main', op: 'send' }));
    assert.equal((await delayedJobs.runDue(later(1000))).failed, 1);
    assert.equal((await delayedJobs.runDue(later(HOUR))).ran, 1);
    assert.equal(mail.sent[0]?.messageId, '<job-1@velo.example>');
  });

  test('[email-t248] refuses an unknown connection', async () => {
    const error = await testTool.rejectionOf(
      emailSchedule.send('nope', { to: 'a@b.example', subject: 's', text: 't' }, { delayMs: 0 }),
    );
    assert.equal((error as DeveloperError).code, 'leyyo.email.not-found');
  });
});
