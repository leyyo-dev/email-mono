import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { emailTransportCheck } from '@leyyo/email-testing';
import { EmailCloudflare } from '@leyyo/email-cloudflare';

describe('transport policy (common-1660)', () => {
  test('[email-t269] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = emailTransportCheck({
      kind: 'cloudflare',
      attach: (name, address, insecure) =>
        EmailCloudflare.named(name)
          .configure({ apiToken: 't', accountId: 'a', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
