import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { emailTransportCheck } from '@leyyo/email-testing';
import { EmailYandex } from '@leyyo/email-yandex';

describe('transport policy (common-1660)', () => {
  test('[email-t282] an http:// endpoint off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = emailTransportCheck({
      kind: 'yandex',
      attach: (name, address, insecure) =>
        EmailYandex.named(name).configure({ endpoint: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
