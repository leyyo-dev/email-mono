import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { emailTransportCheck } from '@leyyo/email-testing';
import { EmailMailgun } from '@leyyo/email-mailgun';

describe('transport policy (common-1660)', () => {
  test('[email-t271] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = emailTransportCheck({
      kind: 'mailgun',
      attach: (name, address, insecure) =>
        EmailMailgun.named(name)
          .configure({ apiKey: 'k', domain: 'mg.velo.example', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
