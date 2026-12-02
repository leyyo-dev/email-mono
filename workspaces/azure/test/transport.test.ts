import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { emailTransportCheck } from '@leyyo/email-testing';
import { EmailAzure } from '@leyyo/email-azure';

describe('transport policy (common-1660)', () => {
  test('[email-t267] an http:// graphUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = emailTransportCheck({
      kind: 'azure',
      attach: (name, address, insecure) =>
        EmailAzure.named(name).configure({ graphUrl: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
