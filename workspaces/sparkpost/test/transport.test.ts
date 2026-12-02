import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { emailTransportCheck } from '@leyyo/email-testing';
import { EmailSparkpost } from '@leyyo/email-sparkpost';

describe('transport policy (common-1660)', () => {
  test('[email-t280] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = emailTransportCheck({
      kind: 'sparkpost',
      attach: (name, address, insecure) =>
        EmailSparkpost.named(name).configure({ apiKey: 'k', baseUrl: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
