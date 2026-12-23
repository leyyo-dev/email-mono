import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { emails } from '@leyyo/email';
import { EMAIL_CLOUDFLARE_CONFIG, EmailCloudflare } from '@leyyo/email-cloudflare';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real message through Cloudflare Email Service when the token, the account, the sender
// and the recipient are all set: EMAIL_CLOUDFLARE_API_TOKEN, EMAIL_CLOUDFLARE_ACCOUNT_ID,
// EMAIL_CLOUDFLARE_FROM (an address of an onboarded sending domain) and EMAIL_CLOUDFLARE_TEST_TO.
// Skipped otherwise. It prints nothing: no token, no address.
const env = testTool.envOf('EMAIL_CLOUDFLARE');
const isSet = ['apiToken', 'accountId', 'from', 'testTo'].every((key) => env[key] !== undefined);

afterAll(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/email-cloudflare',
    target: 'Cloudflare Email Service API v4',
    kind: 'account',
  });
  test('[email-t119] sends one message through Cloudflare and answers its Message-ID', async () => {
    attachFetch();
    const email = EmailCloudflare.configure(EMAIL_CLOUDFLARE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await email.connect();
    try {
      const sent = await email.send({
        to: env['testTo'] ?? '',
        subject: `leyyo email-cloudflare live test ${new Date().toISOString()}`,
        html: '<p>A test message of <b>@leyyo/email-cloudflare</b>; nothing to do.</p>',
        text: 'A test message of @leyyo/email-cloudflare; nothing to do.',
      });
      assert.equal(typeof sent.messageId, 'string');
      assert.notEqual(sent.messageId, '');
    } finally {
      await email.close();
    }
  }, 60_000);
});
