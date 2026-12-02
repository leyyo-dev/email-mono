import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { emailTransportCheck } from '@leyyo/email-testing';
import { EmailTencent } from '@leyyo/email-tencent';

describe('transport policy (common-1660)', () => {
  test('[email-t281] an http:// endpoint off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = emailTransportCheck({
      kind: 'tencent',
      attach: (name, address, insecure) =>
        EmailTencent.named(name)
          .configure({
            secretId: 'id',
            secretKey: 's',
            region: 'ap-guangzhou',
            endpoint: address,
            insecure,
          })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
