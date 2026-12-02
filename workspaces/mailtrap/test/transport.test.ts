import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { emailTransportCheck } from '@leyyo/email-testing';
import { EmailMailtrap } from '@leyyo/email-mailtrap';

describe('transport policy (common-1660)', () => {
  test('[email-t273] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = emailTransportCheck({
      kind: 'mailtrap',
      attach: (name, address, insecure) =>
        EmailMailtrap.named(name).configure({ apiToken: 't', baseUrl: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
