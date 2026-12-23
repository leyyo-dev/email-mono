import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { emails } from '@leyyo/email';
import { EMAIL_SCALEWAY_CONFIG, EmailScaleway } from '@leyyo/email-scaleway';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real message through Scaleway Transactional Email when the key, the project, the
// sender and the recipient are all set: EMAIL_SCALEWAY_SECRET_KEY, EMAIL_SCALEWAY_PROJECT_ID,
// EMAIL_SCALEWAY_FROM (an address of a checked domain) and EMAIL_SCALEWAY_TEST_TO. Skipped
// otherwise. It prints nothing: no secret, no address.
const env = testTool.envOf('EMAIL_SCALEWAY');
const isSet = ['secretKey', 'projectId', 'from', 'testTo'].every((key) => env[key] !== undefined);

afterAll(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/email-scaleway',
    target: 'Scaleway Transactional Email API v1alpha1',
    kind: 'account',
  });
  test('[email-t172] sends one message through Scaleway and answers its Message-ID', async () => {
    attachFetch();
    const email = EmailScaleway.configure(EMAIL_SCALEWAY_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await email.connect();
    try {
      const sent = await email.send({
        to: env['testTo'] ?? '',
        subject: `leyyo email-scaleway live test ${new Date().toISOString()}`,
        html: '<p>A test message of <b>@leyyo/email-scaleway</b>; nothing to do.</p>',
        text: 'A test message of @leyyo/email-scaleway; nothing to do.',
      });
      assert.equal(typeof sent.messageId, 'string');
      assert.notEqual(sent.messageId, '');
    } finally {
      await email.close();
    }
  }, 60_000);
});
