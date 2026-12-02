import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { emailTransportCheck } from '@leyyo/email-testing';
import { EmailScaleway } from '@leyyo/email-scaleway';

describe('transport policy (common-1660)', () => {
  test('[email-t277] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = emailTransportCheck({
      kind: 'scaleway',
      attach: (name, address, insecure) =>
        EmailScaleway.named(name)
          .configure({ secretKey: 's', projectId: 'p', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
