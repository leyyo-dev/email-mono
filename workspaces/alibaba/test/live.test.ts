import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { emails } from '@leyyo/email';
import { EMAIL_ALIBABA_CONFIG, EmailAlibaba } from '@leyyo/email-alibaba';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real message through DirectMail when the AccessKey, the sender and the recipient are
// all set: EMAIL_ALIBABA_ACCESS_KEY_ID, EMAIL_ALIBABA_ACCESS_KEY_SECRET, EMAIL_ALIBABA_FROM (a
// sender address configured in DirectMail), EMAIL_ALIBABA_TEST_TO, and EMAIL_ALIBABA_BASE_URL
// outside Hangzhou. Skipped otherwise. It prints nothing: no secret, no address.
// EMAIL_ALIBABA_TEST_TEMPLATE_ID (a template of the account) adds a message sent with it.
const env = testTool.envOf('EMAIL_ALIBABA');
const isSet = ['accessKeyId', 'accessKeySecret', 'from', 'testTo'].every(
  (key) => env[key] !== undefined,
);

afterAll(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/email-alibaba',
    target: 'Alibaba Cloud DirectMail API 2015-11-23',
    kind: 'account',
  });
  test('[email-t51] sends one message through DirectMail and answers its EnvId', async () => {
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

  test.skipIf(env['testTemplateId'] === undefined)(
    '[email-t52] sends one message with a template of the account',
    async () => {
      attachFetch();
      const email = EmailAlibaba.configure(EMAIL_ALIBABA_CONFIG).attach();
      config.load({ sources: [envSource()] });
      await email.connect();
      try {
        const sent = await email.send({
          to: env['testTo'] ?? '',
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
