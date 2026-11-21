import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { emails } from '@leyyo/email';
import { EMAIL_ALIBABA_CONFIG, EmailAlibaba } from '@leyyo/email-alibaba';
import { attachFetch } from './fake-api.ts';

// Sends one real message through DirectMail when the AccessKey, the sender and the recipient are
// all set: EMAIL_ALIBABA_ACCESS_KEY_ID, EMAIL_ALIBABA_ACCESS_KEY_SECRET, EMAIL_ALIBABA_FROM (a
// sender address configured in DirectMail), EMAIL_ALIBABA_TEST_TO, and EMAIL_ALIBABA_BASE_URL
// outside Hangzhou. Skipped otherwise. It prints nothing: no secret, no address.
const env = testTool.envOf('EMAIL_ALIBABA');
const isSet = ['accessKeyId', 'accessKeySecret', 'from', 'testTo'].every(
  (key) => env[key] !== undefined,
);

afterAll(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('[4.1] live', () => {
  test('[4.1.1] sends one message through DirectMail and answers its EnvId', async () => {
    attachFetch();
    const email = EmailAlibaba.configure(EMAIL_ALIBABA_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await email.connect();
    try {
      const sent = await email.send({
        to: env['testTo'] ?? '',
        subject: `leyyo email-alibaba live test ${new Date().toISOString()}`,
        html: '<p>A test message of <b>@leyyo/email-alibaba</b>; nothing to do.</p>',
        text: 'A test message of @leyyo/email-alibaba; nothing to do.',
      });
      assert.equal(typeof sent.messageId, 'string');
      assert.notEqual(sent.messageId, '');
    } finally {
      await email.close();
    }
  }, 60_000);
});
