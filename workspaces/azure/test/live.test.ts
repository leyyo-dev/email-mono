import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { emails } from '@leyyo/email';
import { EMAIL_AZURE_CONFIG, EmailAzure } from '@leyyo/email-azure';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real message through Microsoft Graph when the tenant, the app and the recipient are
// all set: EMAIL_AZURE_TENANT_ID, EMAIL_AZURE_CLIENT_ID, EMAIL_AZURE_CLIENT_SECRET,
// EMAIL_AZURE_FROM (a mailbox of the tenant) and EMAIL_AZURE_TEST_TO. Skipped otherwise. It prints
// nothing: no secret, no address.
const env = testTool.envOf('EMAIL_AZURE');
const isSet = ['tenantId', 'clientId', 'clientSecret', 'from', 'testTo'].every(
  (key) => env[key] !== undefined,
);

afterAll(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/email-azure',
    target: 'Microsoft Graph v1.0 sendMail (Microsoft 365)',
    kind: 'account',
  });
  test('[email-t65] sends one message through Graph and answers its request id', async () => {
    attachFetch();
    const email = EmailAzure.configure(EMAIL_AZURE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await email.connect();
    try {
      const sent = await email.send({
        to: env['testTo'] ?? '',
        subject: `leyyo email-azure live test ${new Date().toISOString()}`,
        html: '<p>A test message of <b>@leyyo/email-azure</b>; nothing to do.</p>',
        attachments: [
          { filename: 'live-test.txt', content: 'leyyo email-azure', contentType: 'text/plain' },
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
