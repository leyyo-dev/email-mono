import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { emails } from '@leyyo/email';
import { EMAIL_YANDEX_CONFIG, EmailYandex } from '@leyyo/email-yandex';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real message through Yandex Cloud Postbox when the key, the sender and the recipient
// are all set: EMAIL_YANDEX_ACCESS_KEY_ID, EMAIL_YANDEX_SECRET_ACCESS_KEY, EMAIL_YANDEX_FROM (an
// address of a verified domain) and EMAIL_YANDEX_TEST_TO. Skipped otherwise. It prints nothing: no
// secret, no address.
const env = testTool.envOf('EMAIL_YANDEX');
const isSet = ['accessKeyId', 'secretAccessKey', 'from', 'testTo'].every(
  (key) => env[key] !== undefined,
);

afterAll(() => {
  emails.$testReset();
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/email-yandex',
    target: 'Yandex Cloud Postbox (Amazon SES v2 compatible API)',
    kind: 'account',
  });
  test('[email-t221] sends one message through Postbox and answers its id', async () => {
    const email = EmailYandex.configure(EMAIL_YANDEX_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await email.connect();
    try {
      const sent = await email.send({
        to: env['testTo'] ?? '',
        subject: `leyyo email-yandex live test ${new Date().toISOString()}`,
        html: '<p>A test message of <b>@leyyo/email-yandex</b>; nothing to do.</p>',
        text: 'A test message of @leyyo/email-yandex; nothing to do.',
        attachments: [
          { filename: 'live-test.txt', content: 'leyyo email-yandex', contentType: 'text/plain' },
        ],
      });
      assert.equal(typeof sent.messageId, 'string');
      assert.notEqual(sent.messageId, '');
    } finally {
      await email.close();
    }
  }, 60_000);
});
