import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { emails } from '@leyyo/email';
import { EMAIL_ACS_CONFIG, EmailAcs } from '@leyyo/email-acs';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real message through Azure Communication Services Email when the resource, the sender
// and the recipient are all set: EMAIL_ACS_CONNECTION_STRING, or EMAIL_ACS_ENDPOINT with
// EMAIL_ACS_TENANT_ID, EMAIL_ACS_CLIENT_ID and EMAIL_ACS_CLIENT_SECRET; EMAIL_ACS_FROM (a sender of
// a domain linked to the resource) and EMAIL_ACS_TEST_TO. Skipped otherwise. It prints nothing: no
// secret, no address.
const env = testTool.envOf('EMAIL_ACS');
const hasKey = env['connectionString'] !== undefined;
const hasEntra = ['endpoint', 'tenantId', 'clientId', 'clientSecret'].every(
  (key) => env[key] !== undefined,
);
const isSet = (hasKey || hasEntra) && env['from'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  emails.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/email-acs',
    target: 'Azure Communication Services Email API 2025-09-01',
    kind: 'account',
  });
  test('[email-t39] sends one message through ACS and answers its operation id', async () => {
    attachFetch();
    const email = EmailAcs.configure(EMAIL_ACS_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await email.connect();
    try {
      const sent = await email.send({
        to: env['testTo'] ?? '',
        subject: `leyyo email-acs live test ${new Date().toISOString()}`,
        html: '<p>A test message of <b>@leyyo/email-acs</b>; nothing to do.</p>',
        text: 'A test message of @leyyo/email-acs; nothing to do.',
        attachments: [
          { filename: 'live-test.txt', content: 'leyyo email-acs', contentType: 'text/plain' },
        ],
      });
      assert.equal(typeof sent.messageId, 'string');
      assert.notEqual(sent.messageId, '');
    } finally {
      await email.close();
    }
  }, 60_000);
});
