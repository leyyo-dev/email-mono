import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { emailTransportCheck } from '@leyyo/email-testing';
import { EmailAcs } from '@leyyo/email-acs';

describe('transport policy (common-1660)', () => {
  test('[email-t265] an http:// endpoint off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = emailTransportCheck({
      kind: 'acs',
      attach: (name, address, insecure) =>
        EmailAcs.named(name).configure({ endpoint: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
