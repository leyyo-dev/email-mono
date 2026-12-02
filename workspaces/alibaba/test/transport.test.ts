import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { emailTransportCheck } from '@leyyo/email-testing';
import { EmailAlibaba } from '@leyyo/email-alibaba';

describe('transport policy (common-1660)', () => {
  test('[email-t266] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = emailTransportCheck({
      kind: 'alibaba',
      attach: (name, address, insecure) =>
        EmailAlibaba.named(name)
          .configure({ accessKeyId: 'id', accessKeySecret: 'secret', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
