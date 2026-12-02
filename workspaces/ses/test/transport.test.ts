import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { emailTransportCheck } from '@leyyo/email-testing';
import { EmailSes } from '@leyyo/email-ses';

describe('transport policy (common-1660)', () => {
  test('[email-t279] an http:// endpoint off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = emailTransportCheck({
      kind: 'ses',
      attach: (name, address, insecure) =>
        EmailSes.named(name).configure({ endpoint: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
