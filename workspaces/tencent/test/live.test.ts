import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { emails } from '@leyyo/email';
import { EMAIL_TENCENT_CONFIG, EmailTencent } from '@leyyo/email-tencent';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real message through Tencent Cloud SES when the key, the region, the sender and the
// recipient are all set: EMAIL_TENCENT_SECRET_ID, EMAIL_TENCENT_SECRET_KEY, EMAIL_TENCENT_REGION,
// EMAIL_TENCENT_FROM (a verified sender address), EMAIL_TENCENT_TEST_TO, and EMAIL_TENCENT_ENDPOINT
// for an international account. The account must be allowed to send without a template. Skipped
// otherwise. It prints nothing: no secret, no address.
// EMAIL_TENCENT_TEST_TEMPLATE_ID (a template of the account) adds a message sent with it.
const env = testTool.envOf('EMAIL_TENCENT');
const isSet = ['secretId', 'secretKey', 'region', 'from', 'testTo'].every(
  (key) => env[key] !== undefined,
);

afterAll(() => {
  emails.$testReset();
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/email-tencent',
    target: 'Tencent Cloud SES API 2020-10-02',
    kind: 'account',
  });
  test('[email-t209] sends one message through Tencent Cloud SES and answers its id', async () => {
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

  test.skipIf(env['testTemplateId'] === undefined)(
    '[email-t210] sends one message with a template of the account',
    async () => {
      const email = EmailTencent.configure(EMAIL_TENCENT_CONFIG).attach();
      config.load({ sources: [envSource()] });
      await email.connect();
      try {
        const sent = await email.send({
          to: env['testTo'] ?? '',
          // Tencent needs a subject next to a template.
          subject: `leyyo email-tencent live template test ${new Date().toISOString()}`,
          template: { id: env['testTemplateId'] ?? '' },
        });
        assert.notEqual(sent.messageId, '');
      } finally {
        await email.close();
      }
    },
    60_000,
  );
});
