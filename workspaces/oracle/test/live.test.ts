import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { emails } from '@leyyo/email';
import { EMAIL_ORACLE_CONFIG, EmailOracle } from '@leyyo/email-oracle';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real message through OCI Email Delivery when the key, the account, the region and the
// recipient are all set: EMAIL_ORACLE_TENANCY_ID, EMAIL_ORACLE_USER_ID, EMAIL_ORACLE_FINGERPRINT,
// EMAIL_ORACLE_PRIVATE_KEY, EMAIL_ORACLE_REGION, EMAIL_ORACLE_COMPARTMENT_ID, EMAIL_ORACLE_FROM (an
// approved sender) and EMAIL_ORACLE_TEST_TO. Skipped otherwise. It prints nothing: no key, no
// address.
const env = testTool.envOf('EMAIL_ORACLE');
const isSet = [
  'tenancyId',
  'userId',
  'fingerprint',
  'privateKey',
  'region',
  'compartmentId',
  'from',
  'testTo',
].every((key) => env[key] !== undefined);

afterAll(() => {
  emails.$testReset();
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/email-oracle',
    target: 'Oracle Cloud Email Delivery',
    kind: 'account',
  });
  test('[email-t151] sends one message through OCI and answers its envelope id', async () => {
    const email = EmailOracle.configure(EMAIL_ORACLE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await email.connect();
    try {
      const sent = await email.send({
        to: env['testTo'] ?? '',
        subject: `leyyo email-oracle live test ${new Date().toISOString()}`,
        html: '<p>A test message of <b>@leyyo/email-oracle</b>; nothing to do.</p>',
        text: 'A test message of @leyyo/email-oracle; nothing to do.',
        attachments: [
          { filename: 'live-test.txt', content: 'leyyo email-oracle', contentType: 'text/plain' },
        ],
      });
      assert.equal(typeof sent.messageId, 'string');
      assert.notEqual(sent.messageId, '');
    } finally {
      await email.close();
    }
  }, 60_000);
});
