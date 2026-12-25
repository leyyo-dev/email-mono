import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch } from '@leyyo/core/testing';
import {
  EmailAuthenticationError,
  EmailInvalidError,
  EmailProviderError,
  EmailQuotaError,
  EmailRejectedError,
  EmailTimeoutError,
  EmailUnavailableError,
  EmailUncertainSendError,
} from '@leyyo/email';
import en from '../src/assets/i18n/en.json' with { type: 'json' };

// Every exported error class has an en text (the leyyo `txt` rule).
const texts = en as Record<string, Record<string, string> | undefined>;

describe('en texts', () => {
  test('[email-t93] every error class has a text', () => {
    const errors = texts['leyyo.email.error'] ?? {};
    const classes = [
      EmailAuthenticationError,
      EmailInvalidError,
      EmailProviderError,
      EmailQuotaError,
      EmailRejectedError,
      EmailTimeoutError,
      EmailUnavailableError,
      EmailUncertainSendError,
    ];
    for (const cls of classes) {
      assert.equal(typeof errors[cls.name], 'string', cls.name);
    }
    testMatch.same(Object.keys(errors).sort(), classes.map((c) => c.name).sort());
  });

  test('[email-t94] each class answers its status', () => {
    const statuses: [number | undefined, { params: Record<string, unknown> }][] = [
      [503, new EmailUnavailableError()],
      [undefined, new EmailAuthenticationError()],
      [429, new EmailQuotaError()],
      [504, new EmailTimeoutError()],
      [422, new EmailRejectedError()],
      [400, new EmailInvalidError()],
      [502, new EmailProviderError()],
      [422, new EmailUncertainSendError()],
    ];
    for (const [status, e] of statuses) {
      assert.equal(e.params['$status'], status);
    }
  });
});
