import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { emailTransportCheck } from '@leyyo/email-testing';
import { EmailMailjet } from '@leyyo/email-mailjet';

describe('transport policy (common-1660)', () => {
  test('[email-t272] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = emailTransportCheck({
      kind: 'mailjet',
      attach: (name, address, insecure) =>
        EmailMailjet.named(name)
          .configure({ apiKey: 'k', secretKey: 's', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
