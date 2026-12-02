import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { emailTransportCheck } from '@leyyo/email-testing';
import { EmailGmail } from '@leyyo/email-gmail';

describe('transport policy (common-1660)', () => {
  test('[email-t270] an http:// apiUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = emailTransportCheck({
      kind: 'gmail',
      attach: (name, address, insecure) =>
        EmailGmail.named(name).configure({ apiUrl: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
