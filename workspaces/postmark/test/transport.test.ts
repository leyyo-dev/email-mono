import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { emailTransportCheck } from '@leyyo/email-testing';
import { EmailPostmark } from '@leyyo/email-postmark';

describe('transport policy (common-1660)', () => {
  test('[email-t275] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = emailTransportCheck({
      kind: 'postmark',
      attach: (name, address, insecure) =>
        EmailPostmark.named(name)
          .configure({ serverToken: 't', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
