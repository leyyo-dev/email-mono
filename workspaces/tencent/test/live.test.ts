import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { emails } from '@leyyo/email';
import { EMAIL_TENCENT_CONFIG, EmailTencent } from '@leyyo/email-tencent';

// Sends one real message through Tencent Cloud SES when the key, the region, the sender and the
// recipient are all set: EMAIL_TENCENT_SECRET_ID, EMAIL_TENCENT_SECRET_KEY, EMAIL_TENCENT_REGION,
// EMAIL_TENCENT_FROM (a verified sender address), EMAIL_TENCENT_TEST_TO, and EMAIL_TENCENT_ENDPOINT
// for an international account. The account must be allowed to send without a template. Skipped
// otherwise. It prints nothing: no secret, no address.
const env = testTool.envOf('EMAIL_TENCENT');
const isSet = ['secretId', 'secretKey', 'region', 'from', 'testTo'].every(
  (key) => env[key] !== undefined,
);

afterAll(() => {
  emails.$testReset();
  config.$testReset();
});

describe.skipIf(!isSet)('[4.1] live', () => {
  test('[4.1.1] sends one message through Tencent Cloud SES and answers its id', async () => {
    const email = EmailTencent.configure(EMAIL_TENCENT_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await email.connect();
    try {
      const sent = await email.send({
        to: env['testTo'] ?? '',
        subject: `leyyo email-tencent live test ${new Date().toISOString()}`,
        html: '<p>A test message of <b>@leyyo/email-tencent</b>; nothing to do.</p>',
        text: 'A test message of @leyyo/email-tencent; nothing to do.',
        attachments: [
          { filename: 'live-test.txt', content: 'leyyo email-tencent', contentType: 'text/plain' },
        ],
      });
      assert.equal(typeof sent.messageId, 'string');
      assert.notEqual(sent.messageId, '');
    } finally {
      await email.close();
    }
  }, 60_000);
});
