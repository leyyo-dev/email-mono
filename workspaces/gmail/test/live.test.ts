import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { emails } from '@leyyo/email';
import { EMAIL_GMAIL_CONFIG, EmailGmail } from '@leyyo/email-gmail';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real message through the Gmail API when the service account, the sender and the
// recipient are all set: EMAIL_GMAIL_CREDENTIALS_JSON (the key file of the service account),
// EMAIL_GMAIL_FROM (a mailbox of the Workspace domain the account may act as) and
// EMAIL_GMAIL_TEST_TO. Skipped otherwise. It prints nothing: no key, no address.
const env = testTool.envOf('EMAIL_GMAIL');
const isSet = ['credentialsJson', 'from', 'testTo'].every((key) => env[key] !== undefined);

afterAll(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/email-gmail',
    target: 'Gmail API v1 (Google Workspace)',
    kind: 'account',
  });
  test('[email-t131] sends one message through Gmail and answers its id', async () => {
    attachFetch();
    const email = EmailGmail.configure(EMAIL_GMAIL_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await email.connect();
    try {
      const sent = await email.send({
        to: env['testTo'] ?? '',
        subject: `leyyo email-gmail live test ${new Date().toISOString()}`,
        html: '<p>A test message of <b>@leyyo/email-gmail</b>; nothing to do.</p>',
        attachments: [
          { filename: 'live-test.txt', content: 'leyyo email-gmail', contentType: 'text/plain' },
        ],
        tags: ['leyyo-live-test'],
      });
      assert.equal(typeof sent.messageId, 'string');
      assert.notEqual(sent.messageId, '');
    } finally {
      await email.close();
    }
  }, 60_000);
});
