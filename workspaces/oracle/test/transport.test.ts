import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { emailTransportCheck } from '@leyyo/email-testing';
import { EmailOracle } from '@leyyo/email-oracle';

describe('transport policy (common-1660)', () => {
  test('[email-t274] an http:// endpoint off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = emailTransportCheck({
      kind: 'oracle',
      attach: (name, address, insecure) =>
        EmailOracle.named(name)
          .configure({
            tenancyId: 'ocid1.tenancy',
            userId: 'ocid1.user',
            fingerprint: 'aa:bb',
            privateKey: 'key',
            region: 'eu-frankfurt-1',
            compartmentId: 'ocid1.compartment',
            endpoint: address,
            insecure,
          })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
